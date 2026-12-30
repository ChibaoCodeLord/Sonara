from src.config.paths import DATA_ROOT, ROOT
import argparse
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
import json
import mimetypes
import threading
import traceback
import webbrowser
import sys

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--host',default=os.environ.get('QBH_HOST','127.0.0.1'))
    parser.add_argument('--port',type=int,default=7860)
    parser.add_argument('--checkpoint')
    parser.add_argument('--no-browser',action='store_true')
    parser.add_argument('--device',choices=['cpu','cuda'])
    parser.add_argument('--search-mode',choices=['v8_sota','embedding','melody','hybrid','cascade','two_model_cnn','neural','neural_residual','neural_residual_diverse','neural_residual_rrf','neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_stage4_rrf','neural_v7_finetuned'],default='v8_sota')
    parser.add_argument('--stem-root',type=Path)
    parser.add_argument('--feedback-dir',type=Path,help='Thư mục nhãn/audio phản hồi; mặc định demo/feedback')
    parser.add_argument('--corpus',choices=['demo_library','catalog'],default='demo_library',help='Nguồn thư viện đối chiếu')
    parser.add_argument('--prepare-cnn',action='store_true',help='Tạo cache CNN rồi thoát')
    parser.add_argument('--prepare-index',action='store_true',help='Tạo cache embedding rồi thoát')
    args=parser.parse_args()
    if args.prepare_index and args.prepare_cnn:
        parser.error('Chỉ chọn một chế độ chuẩn bị chỉ mục')
    if args.checkpoint:
        ckpt_arg=Path(args.checkpoint)
        if not ckpt_arg.is_absolute() and not ckpt_arg.exists():
            candidate=DATA_ROOT/ckpt_arg
            if candidate.exists():
                args.checkpoint=str(candidate)
    if args.prepare_cnn and not args.checkpoint:
        args.checkpoint=DATA_ROOT/'checkpoints/qbh_final_v6_2_best.pth'
    try:
        from src.retrieval.engine import DemoEngine
        engine=DemoEngine(
            args.checkpoint,
            args.device,
            'embedding' if args.prepare_cnn or args.prepare_index else args.search_mode,
            args.stem_root,
            args.feedback_dir,
            corpus_source=args.corpus,
            defer_rebuild=not (args.prepare_cnn or args.prepare_index),
        )
    except ImportError as error:
        raise SystemExit('Thiếu thư viện. Chạy scripts/Install_Dependencies.bat trước. Chi tiết: '+str(error))
    if args.prepare_index:
        print(f'Chỉ mục {engine.model_label} đã sẵn sàng: {len(engine.songs)} bài.',flush=True)
        return
    if args.prepare_cnn:
        rerankers={(model.hop,model.mid_block):model for model in (engine.neural,engine.neural_residual,engine.neural_hard_negatives,engine.neural_stage4,engine.neural_stage5,engine.neural_v7_stage4,engine.neural_v7_finetuned) if model}
        if not rerankers:
            raise SystemExit('Cần v6.2 và checkpoint CNN tương thích để chuẩn bị cache.')
        for model in rerankers.values():
            missing=[song for song in engine.songs.values() if not model.cache_path(song).is_file()]
            print(f'CNN cache ({model.hop}s, mid={model.mid_block}): {len(missing)}/{len(engine.songs)} bài cần chuẩn bị.',flush=True)
            for song in missing:
                model.reference(song)
        print('CNN cache đã sẵn sàng.',flush=True)
        return
    lock=threading.Lock()
    _model_hash_cache={}
    def available_models():
        seen_hashes=set()
        out={}
        ckpt_dir=DATA_ROOT/'checkpoints'
        paths=sorted(
            (p.resolve() for p in (ckpt_dir.iterdir() if ckpt_dir.is_dir() else ())
             if p.is_file() and (p.suffix.lower() in {'.pt','.pth'} or p.name=='qbh_final_v7_train_outputs-4.zip')),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if engine.checkpoint.is_file() and engine.checkpoint not in paths:
            paths.append(engine.checkpoint)
        from src.retrieval.engine import file_hash
        for p in paths:
            st=p.stat()
            ck=(str(p),st.st_size,st.st_mtime_ns)
            h=_model_hash_cache.get(ck)
            if h is None:
                h=file_hash(p)
                _model_hash_cache[ck]=h
            if h in seen_hashes:
                continue
            seen_hashes.add(h)
            out[p.name]=p
        return out
    def state():
        return {'model':engine.info,'corpus_source':engine.corpus_source,'indexing':engine.indexing_status,
                'songs':engine.library(),
                'models':[{'id':name,'label':name} for name in available_models()]}

    class Handler(BaseHTTPRequestHandler):
        def send(self,data,status=200,kind='application/json; charset=utf-8'):
            if kind.startswith('application/json'):data=json.dumps(data,ensure_ascii=False,allow_nan=False).encode('utf-8')
            self.send_response(status);self.send_header('Content-Type',kind)
            self.send_header('Content-Length',str(len(data)));self.send_header('X-Content-Type-Options','nosniff')
            self.end_headers();self.wfile.write(data)
        def do_GET(self):
            parsed=urlparse(self.path);path=parsed.path
            try:
                if path=='/health':return self.send({'online':True,'model':engine.info,'corpus_source':engine.corpus_source,'indexing':engine.indexing_status,'indexed_tracks':len(engine.songs)})
                if path=='/api/indexing-status':return self.send({'online':True,'corpus_source':engine.corpus_source,'indexing':engine.indexing_status,'indexed_tracks':len(engine.songs)})
                if path=='/api/state':return self.send(state())
                if path.startswith('/query-preview/'):
                    with lock:
                        data=engine.feedback.preview(path.split('/')[-1])
                    return self.send(data,kind='audio/wav')
                if path.startswith('/audio/'):
                    song=engine.songs.get(path.split('/')[-1])
                    if not song:return self.send({'error':'Không có bài hát'},404)
                    source=song['path'];size=source.stat().st_size;start,end=0,size-1
                    value=self.headers.get('Range')
                    if value:
                        import re
                        match=re.fullmatch(r'bytes=(\d*)-(\d*)',value)
                        if not match:raise ValueError('Invalid audio range')
                        first,last=match.groups()
                        if first:start=int(first);end=min(size-1,int(last)) if last else size-1
                        elif last:start=max(0,size-int(last))
                        if start>=size or start>end:return self.send({'error':'Invalid audio range'},416)
                    self.send_response(206 if value else 200)
                    self.send_header('Content-Type',mimetypes.guess_type(str(source))[0] or 'application/octet-stream')
                    self.send_header('Accept-Ranges','bytes');self.send_header('Content-Length',str(end-start+1))
                    if value:self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
                    self.end_headers()
                    with source.open('rb') as stream:
                        stream.seek(start);left=end-start+1
                        while left:
                            block=stream.read(min(left,65536))
                            if not block:break
                            self.wfile.write(block);left-=len(block)
                    return
                if path.startswith('/clip/'):
                    query=parse_qs(parsed.query)
                    with lock:
                        data=engine.clip(path.split('/')[-1],float(query.get('start',['0'])[0]),float(query.get('duration',['10'])[0]))
                    return self.send(data,kind='audio/wav')
                files={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/recorder-worklet.js':'recorder-worklet.js'}
                if path not in files:return self.send({'error':'Not found'},404)
                filename=files[path];data=(ROOT/'static'/filename).read_bytes()
                kind={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'}[Path(filename).suffix]
                return self.send(data,kind=kind)
            except (BrokenPipeError,ConnectionResetError):pass
            except (ValueError,KeyError) as error:self.send({'error':str(error)},400)
            except Exception:
                traceback.print_exc();self.send({'error':'Có lỗi xử lý. Xem server_error.log để biết chi tiết.'},500)
        def do_POST(self):
            nonlocal engine
            origin=self.headers.get('Origin')
            allowed_origins={f'127.0.0.1:{args.port}',f'localhost:{args.port}',f'{args.host}:{args.port}'}
            if origin and urlparse(origin).netloc not in allowed_origins:
                return self.send({'error':'Origin không hợp lệ'},403)
            path=urlparse(self.path).path
            lab_prepare=path=='/api/lab-prepare'
            if lab_prepare:
                if os.environ.get('QBH_LAB_INSTANCE')!='1':return self.send({'error':'Cần engine riêng cho Workbench.'},409)
                path='/api/model'
            if path=='/api/shutdown':
                self.send({'ok':True});threading.Thread(target=self.server.shutdown,daemon=True).start();return
            if path not in {'/api/search','/api/add-song','/api/self-test','/api/reindex','/api/embed-files','/api/remove-songs','/api/feedback','/api/model','/api/corpus'}:
                return self.send({'error':'Not found'},404)
            try:
                length=int(self.headers.get('Content-Length','0'))
                maximum=100*1024*1024 if path=='/api/add-song' else 16384 if path=='/api/feedback' else 25*1024*1024
                if length<0 or length>maximum:return self.send({'error':'File quá lớn'},413)
                data=self.rfile.read(length)
                if len(data)!=length:raise ValueError('Upload chưa đầy đủ')
                if path=='/api/corpus':
                    payload=json.loads(data) if data else {}
                    corpus_source=payload.get('corpus_source') if isinstance(payload,dict) else None
                    bg=bool(payload.get('background',True)) if isinstance(payload,dict) else True
                    if not lock.acquire(blocking=False):return self.send({'error':'Engine đang bận'},409)
                    try:
                        engine.switch_corpus(corpus_source,background=bg)
                        return self.send(state())
                    finally:lock.release()
                if path=='/api/embed-files':
                    payload=json.loads(data) if data else {}
                    corpus_source=payload.get('corpus_source') if isinstance(payload,dict) else None
                    filenames=payload.get('filenames') if isinstance(payload,dict) and isinstance(payload.get('filenames'),list) else []
                    bg=bool(payload.get('background',True)) if isinstance(payload,dict) else True
                    if bg:
                        if not lock.acquire(blocking=False):return self.send({'error':'Engine đang bận'},409)
                        try:
                            status=engine.start_background_upsert(filenames,corpus_source=corpus_source)
                            return self.send({'indexing':status,'corpus_source':engine.corpus_source})
                        finally:lock.release()
                    acquired=lock.acquire(timeout=10.0)
                    if not acquired:return self.send({'error':'Đang xử lý một yêu cầu khác'},409)
                    try:
                        if engine.indexing_status.get('active') or (engine._bg_thread and engine._bg_thread.is_alive()):
                            return self.send({'error':'Index đang bận'},409)
                        indexed_files=[]
                        engine.upsert_files(filenames,corpus_source=corpus_source,indexed_files=indexed_files)
                        live_names={song['path'].name for song in engine.songs.values()}
                        return self.send({'indexed_files':sorted(set(indexed_files).intersection(filenames,live_names)),'checkpoint':engine.checkpoint.name,'indexing':engine.indexing_status,'corpus_source':engine.corpus_source})
                    finally:lock.release()
                if path=='/api/remove-songs':
                    payload=json.loads(data) if data else {}
                    acquired=lock.acquire(timeout=10.0)
                    if not acquired:return self.send({'error':'Đang xử lý một yêu cầu khác'},409)
                    try:
                        res=engine.remove_songs(
                            catalog_track_ids=payload.get('catalog_track_ids') if isinstance(payload,dict) else None,
                            song_ids=payload.get('song_ids') if isinstance(payload,dict) else None,
                            filenames=payload.get('filenames') if isinstance(payload,dict) else None,
                            corpus_source=payload.get('corpus_source') if isinstance(payload,dict) else None,
                        )
                        return self.send(res)
                    finally:lock.release()
                acquired=lock.acquire(timeout=3.0) if path=='/api/search' else lock.acquire(blocking=False)
                if not acquired:return self.send({'error':'Đang xử lý một yêu cầu khác'},409)
                try:
                    if path=='/api/model':
                        payload=json.loads(data)
                        name=payload.get('model') if isinstance(payload,dict) else None
                        next_mode=payload.get('search_mode') if isinstance(payload,dict) and isinstance(payload.get('search_mode'),str) else engine.search_mode
                        next_corpus=payload.get('corpus_source') if isinstance(payload,dict) and payload.get('corpus_source') in {'demo_library','catalog'} else engine.corpus_source
                        bg=bool(payload.get('background',True)) if isinstance(payload,dict) else True
                        models=available_models()
                        if not isinstance(name,str) or name not in models:raise ValueError('Model không hợp lệ')
                        if models[name]!=engine.checkpoint or next_mode!=engine.search_mode or next_corpus!=engine.corpus_source:
                            engine._rebuild_cancel.set()
                            replacement=DemoEngine(models[name],args.device,next_mode,engine.stem_root,args.feedback_dir,corpus_source=next_corpus,defer_rebuild=bg)
                            engine=replacement
                        elif lab_prepare and payload.get('refresh_index') and not engine.indexing_status.get('active'):
                            engine.start_background_rebuild(next_corpus,force=True)
                        return self.send(state())
                    if path in {'/api/search','/api/self-test'}:
                        expected=self.headers.get('X-Expected-Checkpoint')
                        corpus=self.headers.get('X-Expected-Corpus')
                        revision=self.headers.get('X-Expected-Index')
                        idx_st=engine.indexing_status or {}
                        if idx_st.get('active') or (engine._bg_thread and engine._bg_thread.is_alive()):
                            done=int(idx_st.get('done') or 0)
                            total=int(idx_st.get('total') or 0)
                            pct=int(idx_st.get('percent') or 0)
                            return self.send({'error':f'AI QBH Engine đang nạp chỉ mục ({done}/{total} bài · {pct}%). Vui lòng đợi vài giây rồi thử lại.'},409)
                        if idx_st.get('error') or (revision and revision!=engine.info.get('index_revision')) or (expected and expected!=engine.checkpoint.name) or (corpus and corpus!=engine.corpus_source):
                            return self.send({'error':'Engine chưa sẵn sàng với model và kho đã chọn.'},409)
                    if path=='/api/search':
                        try:options=json.loads(self.headers.get('X-Query-Options','null'))
                        except json.JSONDecodeError as error:raise ValueError('X-Query-Options phải là JSON') from error
                        raw_k=(self.headers.get('X-Cascade-K') or '').strip()
                        cascade_k=None
                        if raw_k and raw_k.lower() not in {'auto','0'}:
                            if not raw_k.isascii() or not raw_k.isdecimal():
                                raise ValueError('Top K phải là số nguyên dương')
                            cascade_k=int(raw_k)
                            if cascade_k<1:raise ValueError('Top K phải là số nguyên dương')
                        result=engine.search_bytes(data,self.headers.get('X-Search-Mode'),options,cascade_k)
                        return self.send({**result,'checkpoint':engine.checkpoint.name})
                    if path=='/api/feedback':
                        try:payload=json.loads(data)
                        except (json.JSONDecodeError,UnicodeDecodeError) as error:raise ValueError('Phản hồi phải là JSON') from error
                        return self.send(engine.feedback.save(payload))
                    if path=='/api/self-test':return self.send(engine.self_test())
                    if path=='/api/reindex':
                        payload=json.loads(data) if data else {}
                        next_corpus=payload.get('corpus_source') if isinstance(payload,dict) and payload.get('corpus_source') in {'demo_library','catalog'} else engine.corpus_source
                        bg=bool(payload.get('background',True)) if isinstance(payload,dict) else True
                        engine.switch_corpus(next_corpus,background=bg)
                        return self.send({'songs':engine.library(),'indexing':engine.indexing_status,'corpus_source':engine.corpus_source})
                    name=unquote(self.headers.get('X-File-Name','song.mp3'))
                    return self.send({'songs':engine.add_song(name,data)})
                finally:lock.release()
            except (ValueError,RuntimeError) as error:self.send({'error':str(error)},400)
            except (BrokenPipeError,ConnectionResetError):pass
            except Exception:
                traceback.print_exc();self.send({'error':'Không xử lý được audio. Xem server_error.log.'},500)
    server=ThreadingHTTPServer((args.host,args.port),Handler)
    print(f'READY http://{args.host}:{args.port} — {len(engine.songs)} bài, {engine.info["loaded_tensors"]} tensors, epoch {engine.info["epoch"]}',flush=True)
    if not args.no_browser:webbrowser.open(f'http://127.0.0.1:{args.port}')
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()

if __name__=='__main__':main()
