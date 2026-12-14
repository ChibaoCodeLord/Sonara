import bootstrap
from pathlib import Path
from io import BytesIO
import hashlib
import json
import math
import threading
import time
import zipfile
import numpy as np
import torch
import soundfile as sf
import librosa
from model_definitions import Model, AudioPreprocessor, CQTExtractor
from melody import MelodyCache, align_melody, reciprocal_rank_fusion
from query_processing import process_query
from feedback import FeedbackStore

ROOT=Path(__file__).resolve().parent
AUDIO_EXTENSIONS={'.mp3','.wav','.flac','.ogg','.m4a'}
DIVERSE_MODES=('neural_residual_diverse','neural_residual_rrf')
FUSION_MODES=('neural_residual_rrf','neural_v7_stage4_rrf')
NEURAL_MODES=('neural','neural_residual','neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_stage4_rrf','neural_v7_finetuned',*DIVERSE_MODES)
SEARCH_MODES=('embedding','melody','hybrid','cascade','two_model_cnn',*NEURAL_MODES)
DIVERSE_WINDOWS=6
WINDOW_OVERLAP_PENALTY=.15
NEURAL_RRF_K=10.
CASCADE_CANDIDATES=20
EXPECTED_PREPROCESSING={'version':'coverhunter_official_log_v2_chunk_mask','sample_rate':16000,
    'chunk_seconds':10.0,'hop_seconds':3.0,'n_bins':96,'hop_size':.04,
    'mean_size':3,'target_frames':83,'floor_db':None,'magnitude_eps':1e-9}

def file_hash(path):
    digest=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):digest.update(block)
    return digest.hexdigest()

def digest_json(value):return hashlib.sha256(json.dumps(value,sort_keys=True).encode()).hexdigest()

def local_similarity_score(similarities, reduction='maxmean', pairs=2):
    """Match the v3 notebook's cosine reduction; inputs contain only valid chunks."""
    if similarities.ndim!=2 or not all(similarities.shape) or not np.isfinite(similarities).all():
        raise ValueError('Ma trận similarity rỗng hoặc không hợp lệ')
    if reduction=='maxmean':return float(similarities.max(axis=1).mean())
    if reduction!='bpwr' or type(pairs) is not int or pairs<1:
        raise ValueError('Local scorer không hợp lệ')
    remaining=similarities.copy();selected=[]
    for _ in range(min(pairs,*similarities.shape)):
        row,col=np.unravel_index(int(remaining.argmax()),remaining.shape)
        selected.append(float(remaining[row,col]))
        remaining[row,:]=-np.inf;remaining[:,col]=-np.inf
    return float(np.mean(selected))

class DemoEngine:
    is_v6=False
    local_weight=1.0
    embedding_scorer=None
    def __init__(self,checkpoint=None,device=None,search_mode='hybrid',stem_root=None,feedback_root=None,corpus_source='demo_library',defer_rebuild=False):
        started=time.perf_counter()
        if search_mode not in SEARCH_MODES:raise ValueError('Unknown search mode')
        self.search_mode=search_mode
        self.corpus_source=corpus_source if corpus_source in {'demo_library','catalog'} else 'demo_library'
        self._rebuild_lock=threading.Lock()
        self._rebuild_cancel=threading.Event()
        self._bg_thread=None
        self._cross_reranker=None
        self.indexing_status={'active':False,'corpus_source':self.corpus_source,'done':0,'total':0,'current':'','error':None}
        self.stem_root=Path(stem_root) if stem_root else ROOT/'stems'
        self.melody_cache=MelodyCache(ROOT/'.cache/melody')
        self.feedback=FeedbackStore(feedback_root if feedback_root is not None else ROOT/'feedback')
        if checkpoint is None:
            preferred=next((ROOT/name for name in ('checkpoints/qbh_final_v6_2_best.pth','qbh_v4.zip','checkpoints/qbh_v3_inference.pt','qbh_v3.zip') if (ROOT/name).is_file()),None)
            if preferred is not None:checkpoint=preferred
            else:
                candidates=[p for p in ROOT.glob('best*') if p.suffix.lower() in {'.pth','.pt','.zip'}]
                if len(candidates)!=1:raise ValueError('Thiếu checkpoints/qbh_v3_inference.pt; hãy tải đủ file Git hoặc chỉ định --checkpoint')
                checkpoint=candidates[0]
        self.checkpoint=Path(checkpoint).resolve()
        self.checkpoint_hash=file_hash(self.checkpoint)
        # The downloaded file is a torch.save container despite its .zip extension.
        # Full training checkpoints contain NumPy RNG state; load only this trusted local file.
        checkpoint_source=self.checkpoint
        if zipfile.is_zipfile(self.checkpoint):
            with zipfile.ZipFile(self.checkpoint) as archive:
                names=archive.namelist()
                if not any(n.endswith('/data.pkl') or n=='data.pkl' for n in names):
                    weights=[n for n in names if n.lower().endswith(('.pth','.pt'))]
                    if self.checkpoint.name=='qbh_final_v7_train_outputs-4.zip':
                        weights=[n for n in weights if n=='train/qbh_final_v7_best.pth']
                    if len(weights)!=1:raise ValueError('ZIP cần chứa đúng một checkpoint .pth/.pt')
                    checkpoint_source=BytesIO(archive.read(weights[0]))
        checkpoint=torch.load(checkpoint_source,map_location='cpu',weights_only=False)
        pipeline=checkpoint.get('run_contract',{}).get('config',{}).get('pipeline')
        profiles={
            'qbh_final_v6_1':('QBH v6.1',.5,'0.5 local MaxMean + 0.5 global max'),
            'qbh_final_v6_2':('QBH v6.2',.75,'0.75 local MaxMean + 0.25 global max'),
        }
        self.is_v6=pipeline in profiles
        self.is_v7=pipeline=='qbh_final_v7_final'
        self.is_v8=pipeline=='qbh_final_v8_2x_41f_256d'
        self.model_label,self.local_weight,self.embedding_scorer=profiles.get(pipeline,('Model v3',1.,None))
        if self.is_v7:
            self.model_label='QBH v7 · MaxMean đối chiếu'
        elif self.is_v8:
            self.model_label='QBH v8 · Diagonal Shingle'
        self.preprocessing=dict(EXPECTED_PREPROCESSING)
        if self.is_v6 or self.is_v7 or self.is_v8:
            pre=checkpoint['run_contract']['preprocessing']
            expected={'sr':16000,'chunk_seconds':10,'hop_seconds':3,'final_anchored_window':True,
                      'bins':96,'frames':83,'cqt_hop':.04,'cqt_mean':3,'floor_db':-80.0}
            if pre!=expected:raise ValueError('Preprocessing '+self.model_label+' không được hỗ trợ')
            if self.is_v6 and checkpoint['run_contract']['config'].get('score')!=self.embedding_scorer:
                raise ValueError('Scorer '+self.model_label+' không được hỗ trợ')
            self.preprocessing['floor_db']=-80.0
        contract=checkpoint.get('contract',{})
        if self.is_v6 or self.is_v7 or self.is_v8:
            contract={'schema_version':3,'preprocessing':EXPECTED_PREPROCESSING,
                      'architecture':{'local_unit':'chunk_10s','embedding_dim':128,'num_blocks':6,
                                      'attention_dim':256,'local_dim':128,'local_score':'maxmean'},
                      'training_config':{'local_reduction':'maxmean','bpwr_pairs':2}}
        schema=contract.get('schema_version')
        if schema not in {2,3,4} or contract.get('architecture',{}).get('local_unit')!='chunk_10s':
            raise ValueError('Demo yêu cầu checkpoint chunk-local schema v2/v3/v4')
        if contract.get('preprocessing')!=EXPECTED_PREPROCESSING:
            raise ValueError('Preprocessing checkpoint khác pipeline được hỗ trợ')
        architecture=contract['architecture']
        if any(architecture.get(k)!=v for k,v in {'embedding_dim':128,'num_blocks':6,
                                                  'attention_dim':256,'local_dim':128}.items()):
            raise ValueError('Kiến trúc checkpoint không tương thích')
        training_config=contract.get('training_config',{})
        if schema in {3,4}:
            self.local_reduction=training_config.get('local_reduction')
            self.bpwr_pairs=training_config.get('bpwr_pairs')
            if self.local_reduction!=architecture.get('local_score'):
                raise ValueError('Scorer architecture và training_config không khớp')
        else:
            self.local_reduction='maxmean';self.bpwr_pairs=2
            if architecture.get('local_score') not in {'mean_query_max_reference','maxmean'}:
                raise ValueError('Scorer schema v2 không được hỗ trợ')
        if self.local_reduction not in {'maxmean','bpwr'} or type(self.bpwr_pairs) is not int or self.bpwr_pairs<1:
            raise ValueError('Local scorer checkpoint không được hỗ trợ')
        self.device=torch.device(device or ('cuda' if torch.cuda.is_available() else 'cpu'))
        torch.set_num_threads(min(4,max(1,__import__('os').cpu_count() or 1)))
        hp={'input_dim':96,'embed_dim':128,'encoder':{'output_dims':128,'num_blocks':6,'attention_dim':256},
            'pool_type':'attention','ce':{'output_dims':30000,'weight':1.,'gamma':2},
            'triplet':{'margin':.3,'weight':.1},'center':{'weight':0.}}
        self.model=Model(hp)
        state=checkpoint['model_state_dict']
        prefix='feature_extractor.'
        backbone={key[len(prefix):]:value for key,value in state.items() if key.startswith(prefix)}
        if set(backbone)!=set(self.model.state_dict()):raise ValueError('Thiếu/thừa tensor backbone')
        if any(not torch.isfinite(v).all() for v in backbone.values() if v.is_floating_point()):
            raise ValueError('Checkpoint có NaN/Inf')
        self.model.load_state_dict(backbone,strict=True)
        self.model.to(self.device).eval()
        self.prep=AudioPreprocessor(sample_rate=16000,chunk_duration=10.,hop_duration=3.)
        self.cqt=CQTExtractor(sample_rate=16000,target_frames=83)
        self.cqt.cqt_impl.floor_db=self.preprocessing['floor_db']
        self.info={'checkpoint':self.checkpoint.name,'schema_version':schema,'epoch':checkpoint.get('epoch'),
                   'validation_mrr':checkpoint.get('best_val_mrr',checkpoint.get('best_mrr')),'label':self.model_label,'pipeline':pipeline,'embedding_scorer':self.embedding_scorer or self.local_reduction,'device':str(self.device),
                   'loaded_tensors':len(backbone),'checkpoint_sha256':self.checkpoint_hash,
                   'local_reduction':self.local_reduction,'bpwr_pairs':self.bpwr_pairs,
                   'search_mode':search_mode,'corpus_source':self.corpus_source,'cascade_candidates':CASCADE_CANDIDATES,
                   'melody_contract':self.melody_cache.extractor.contract,
                   'alignment_policy':'slope_bounded_subsequence_v1_pitch_coverage_0.1',
                   'preprocessing':self.preprocessing}
        self.cache_dir=ROOT/'.cache/embeddings';self.cache_dir.mkdir(parents=True,exist_ok=True)
        (ROOT/'library').mkdir(exist_ok=True)
        (ROOT/'catalog_library').mkdir(exist_ok=True)
        self.neural=self.neural_residual=self.neural_hard_negatives=self.neural_stage4=self.neural_stage5=None
        if self.info.get('pipeline')=='qbh_final_v6_2':
            for mode, filename in (('neural','cnn.zip'),('neural_residual','cnn_res.zip'),
                                   ('neural_hard_negatives','cnn_hard_negatives.zip'),('neural_stage4','cnn_stage4.zip'),('neural_stage5','cnn_stage5.zip')):
                archive=ROOT/'checkpoints'/filename
                if archive.is_file():
                    try:
                        from neural_reranker import NeuralReranker
                        setattr(self,mode,NeuralReranker(
                            self,archive,residual=mode!='neural',
                            training_snapshot=mode=='neural_hard_negatives',two_channel=mode in {'neural_stage4','neural_stage5'}))
                    except Exception as error:
                        print(f'{filename} unavailable: {error}',flush=True)
        self.neural_v7_stage4=None
        archive=ROOT/'checkpoints/cnn_stage4.zip'
        if (self.is_v7 or self.is_v8) and archive.is_file():
            try:
                from neural_reranker import NeuralReranker
                self.neural_v7_stage4=NeuralReranker(self,archive,two_channel=True,experimental_v7=True)
            except Exception as error:
                print(f'v7 + Stage 4 unavailable: {error}',flush=True)
        self.neural_v7_finetuned=None
        finetuned=ROOT/'checkpoints/cnn_stage4_v7.zip'
        if (self.is_v7 or self.is_v8) and finetuned.is_file():
            try:
                from neural_reranker import NeuralReranker
                self.neural_v7_finetuned=NeuralReranker(self,finetuned,two_channel=True,training_snapshot=True)
            except Exception as error:
                print(f'v7 fine-tuned CNN unavailable: {error}',flush=True)
        for mode in ('neural','neural_residual','neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_finetuned'):
            self.info[f'{mode}_available']=getattr(self,mode) is not None
        if self.neural_hard_negatives is not None:
            self.info['neural_hard_negatives_epoch']=self.neural_hard_negatives.epoch
        if self.neural_stage4 is not None:
            self.info['neural_stage4_epoch']=self.neural_stage4.epoch
        if self.neural_stage5 is not None:
            self.info['neural_stage5_epoch']=self.neural_stage5.epoch
        if self.neural_v7_finetuned is not None:
            self.info['neural_v7_finetuned_epoch']=self.neural_v7_finetuned.epoch
        self.info['neural_v7_stage4_rrf_available']=self.info['neural_v7_stage4_available']
        for mode in DIVERSE_MODES:
            self.info[f'{mode}_available']=self.info['neural_residual_available']
        self.info['two_model_cnn_available']=(ROOT/'checkpoints/qbh_final_v6_2_best.pth').is_file() and (ROOT/'checkpoints/cnn_stage5.zip').is_file()
        if search_mode in NEURAL_MODES and not self.info[f'{search_mode}_available']:
            raise ValueError('Chế độ CNN không khả dụng với checkpoint đang chọn')
        self.songs={}
        if defer_rebuild:
            self.start_background_rebuild(self.corpus_source)
        else:
            self.rebuild(self.corpus_source)
        self.info['startup_seconds']=round(time.perf_counter()-started,3)

    @staticmethod
    def load_wave(source,max_seconds=1800):
        try:y,sr=sf.read(source,dtype='float32',always_2d=True)
        except Exception as error:raise ValueError('Không đọc được audio. Hãy dùng WAV, MP3 hoặc FLAC.') from error
        if len(y)==0 or not np.isfinite(y).all():raise ValueError('Audio rỗng hoặc NaN/Inf')
        duration=len(y)/sr
        if duration>max_seconds:raise ValueError(f'Audio vượt quá {max_seconds} giây')
        y=y.mean(axis=1)
        if sr!=16000:y=librosa.resample(y,orig_sr=sr,target_sr=16000)
        peak=float(np.max(np.abs(y)))
        if peak<=1e-6:raise ValueError('Audio im lặng; hãy kiểm tra micro hoặc chọn file khác')
        y=y/max(.001,peak)*.999
        return np.asarray(y,dtype='float32'),duration

    def extract(self,y):
        chunks=self.prep.slice_into_chunks(y)
        if len(y)<=160000:starts=[0.]
        else:
            starts=[i/16000 for i in range(0,len(y)-160000+1,48000)]
            final=(len(y)-160000)/16000
            if final>starts[-1]:starts.append(final)
        assert len(chunks)==len(starts)
        features=[]
        with torch.inference_mode():
            for offset in range(0,len(chunks),16):
                cqts=torch.stack([self.cqt.extract(c) for c in chunks[offset:offset+16]])
                vector=self.model(cqts[:,0].transpose(1,2).to(self.device))
                vector=torch.nn.functional.normalize(vector.float(),dim=-1)
                if not torch.isfinite(vector).all():raise ValueError('Embedding NaN/Inf')
                features.append(vector.cpu().numpy())
        return np.concatenate(features),starts

    def _load_catalog_manifest(self):
        manifest_path=ROOT/'catalog_library'/'catalog_manifest.json'
        if not manifest_path.is_file():return {}
        try:
            data=json.loads(manifest_path.read_text(encoding='utf-8'))
            return data if isinstance(data,dict) else {}
        except Exception:
            return {}

    def rebuild(self,corpus_source=None,cancel_event=None):
        if corpus_source in {'demo_library','catalog'}:
            self.corpus_source=corpus_source
            self.info['corpus_source']=corpus_source
        manifest=self._load_catalog_manifest() if self.corpus_source=='catalog' else {}
        if self.corpus_source=='catalog':
            catalog_dir=ROOT/'catalog_library'
            catalog_dir.mkdir(exist_ok=True)
            sources=sorted(p for p in catalog_dir.iterdir()
                           if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS)
        else:
            sources=sorted(p for p in list(ROOT.iterdir())+list((ROOT/'library').iterdir())
                           if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS)
        updated={}
        total=len(sources)
        self.indexing_status={'active':bool(total),'corpus_source':self.corpus_source,'done':0,'total':total,'current':'','error':None}
        for idx,path in enumerate(sources,1):
            if cancel_event and cancel_event.is_set():
                self.indexing_status={**self.indexing_status,'active':False}
                return None
            self.indexing_status={'active':True,'corpus_source':self.corpus_source,'done':idx-1,'total':total,'current':path.name,'error':None}
            try:
                sha=file_hash(path);song_id=sha[:20]
                if song_id in updated:continue
                key=digest_json({'model':self.checkpoint_hash,'audio':sha,'preprocessing':self.preprocessing})
                cache=self.cache_dir/(key+'.npz')
                if cache.exists():
                    with np.load(cache,allow_pickle=False) as saved:
                        embeddings=saved['embeddings'];starts=saved['starts'].tolist();duration=float(saved['duration'])
                else:
                    print('Indexing:',path.name,flush=True)
                    y,duration=self.load_wave(path)
                    embeddings,starts=self.extract(y)
                    temp=cache.with_suffix('.tmp')
                    with temp.open('wb') as stream:
                        np.savez_compressed(stream,embeddings=embeddings,starts=np.array(starts),duration=duration)
                    temp.replace(cache)
                if embeddings.ndim!=2 or embeddings.shape!=(len(starts),128) or not np.isfinite(embeddings).all():
                    raise ValueError('Embedding cache lỗi: '+str(cache))
                meta=manifest.get(path.stem) or manifest.get(path.name) or {}
                title=f"{meta['title']} — {meta['artist']}" if (meta.get('title') and meta.get('artist')) else (meta.get('title') or path.stem)
                updated[song_id]={'song_id':song_id,'title':title,'catalog_track_id':meta.get('track_id') or None,'path':path,'sha256':sha,
                                  'embeddings':embeddings,'starts':starts,'duration':duration}
                if self.search_mode!='embedding':
                    updated[song_id]['melody']=self.melody_cache.get(sha,lambda:self.load_wave(path)[0])
            except Exception as err:
                print(f'Skip corrupt/unreadable audio {path.name}: {err}',flush=True)
                continue
            # Only complete, hash-verified stems with the same timeline may be indexed.
            stem_directory=self.stem_root/sha
            stem_metadata=stem_directory/'stem.json';stem_audio=stem_directory/'vocals.wav'
            if stem_metadata.exists() and stem_audio.exists():
                meta=json.loads(stem_metadata.read_text(encoding='utf-8'))
                if meta.get('source_sha256')!=sha or not meta.get('complete'):
                    continue
                stem_sha=file_hash(stem_audio)
                if meta.get('vocal_sha256')!=stem_sha:raise ValueError('Vocal stem hash mismatch: '+str(stem_audio))
                stem_y,stem_duration=self.load_wave(stem_audio)
                if abs(stem_duration-duration)>.15:raise ValueError('Vocal stem timeline mismatch')
                stem_key=digest_json({'model':self.checkpoint_hash,'vocal':stem_sha,'preprocessing':self.preprocessing})
                stem_cache=self.cache_dir/(stem_key+'.npz')
                if stem_cache.exists():
                    with np.load(stem_cache,allow_pickle=False) as saved:
                        stem_embedding=saved['embeddings'];stem_starts=saved['starts'].tolist()
                else:
                    stem_embedding,stem_starts=self.extract(stem_y)
                    temporary=stem_cache.with_suffix('.tmp')
                    with temporary.open('wb') as stream:np.savez_compressed(stream,embeddings=stem_embedding,starts=stem_starts)
                    temporary.replace(stem_cache)
                if (stem_embedding.ndim!=2 or stem_embedding.shape!=(len(stem_starts),128)
                    or not np.isfinite(stem_embedding).all() or not len(stem_starts)
                    or not np.isfinite(stem_starts).all() or np.any(np.diff(stem_starts)<=0)):
                    raise ValueError('Vocal embedding cache lỗi: '+str(stem_cache))
                updated[song_id]['vocal_embeddings']=stem_embedding
                updated[song_id]['vocal_starts']=stem_starts
                if self.search_mode!='embedding':
                    updated[song_id]['vocal_melody']=self.melody_cache.get(stem_sha,lambda:stem_y)
                updated[song_id]['vocal_source']=meta.get('model','external')
            if cancel_event and idx%10==0:
                self.songs=dict(updated)
        if cancel_event and cancel_event.is_set():
            self.indexing_status={**self.indexing_status,'active':False}
            return None
        self.songs=updated
        self.info['corpus_source']=self.corpus_source
        self.info['vocal_songs']=sum('vocal_embeddings' in song for song in updated.values())
        self.info['vocal_ranking_enabled']=bool(updated) and self.info['vocal_songs']==len(updated)
        self.indexing_status={'active':False,'corpus_source':self.corpus_source,'done':total,'total':total,'current':'','error':None}
        self.save_index()
        return self.library()

    def start_background_rebuild(self,corpus_source=None,force=False):
        with self._rebuild_lock:
            target=corpus_source if corpus_source in {'demo_library','catalog'} else self.corpus_source
            if not force and target==self.corpus_source and self._bg_thread and self._bg_thread.is_alive():
                return self.indexing_status
            self._rebuild_cancel.set()
            if self._bg_thread and self._bg_thread.is_alive():
                self._bg_thread.join(timeout=1.5)
            self._rebuild_cancel=threading.Event()
            cancel=self._rebuild_cancel
            same_corpus=(target==self.corpus_source)
            self.corpus_source=target
            self.info['corpus_source']=target
            # Only clear live songs immediately when switching between different corpora
            if not same_corpus:
                self.songs={}
            def worker():
                try:
                    self.rebuild(target,cancel_event=cancel)
                except Exception as err:
                    self.indexing_status={'active':False,'corpus_source':target,'done':0,'total':0,'current':'','error':str(err)}
                    print(f'Background rebuild error: {err}',flush=True)
            self._bg_thread=threading.Thread(target=worker,daemon=True)
            self._bg_thread.start()
            return self.indexing_status

    def switch_corpus(self,corpus_source,background=True):
        if corpus_source not in {'demo_library','catalog'}:
            raise ValueError('corpus_source phải là demo_library hoặc catalog')
        if background:
            return self.start_background_rebuild(corpus_source)
        with self._rebuild_lock:
            self._rebuild_cancel.set()
            if self._bg_thread and self._bg_thread.is_alive():
                self._bg_thread.join(timeout=2.0)
            self._rebuild_cancel=threading.Event()
            return self.rebuild(corpus_source)

    def library(self):
        return [{k:v for k,v in song.items() if k not in {'path','embeddings','starts','melody',
                  'vocal_embeddings','vocal_starts','vocal_melody'}} |
                {'chunks':len(song['starts'])} for song in self.songs.values()]

    def save_index(self):
        value={'model':self.info,'corpus_source':self.corpus_source,'songs':self.library()}
        raw=json.dumps(value,ensure_ascii=False,indent=2)
        (ROOT/'.cache/library_index.json').write_text(raw,encoding='utf-8')
        (ROOT/f'.cache/library_index_{self.corpus_source}.json').write_text(raw,encoding='utf-8')

    def _get_cross_model_reranker(self):
        if self.neural_stage5 is not None:
            return self.neural_stage5
        if self._cross_reranker is not None:
            return self._cross_reranker
        v62_ckpt=(ROOT/'checkpoints/qbh_final_v6_2_best.pth').resolve()
        cnn_zip=(ROOT/'checkpoints/cnn_stage5.zip').resolve()
        if not v62_ckpt.is_file() or not cnn_zip.is_file():
            raise ValueError('Thiếu qbh_final_v6_2_best.pth hoặc cnn_stage5.zip để chạy Phase 2 CNN.')
        raw=torch.load(v62_ckpt,map_location='cpu',weights_only=False)
        backbone={k[len('feature_extractor.'):]:v for k,v in raw['model_state_dict'].items() if k.startswith('feature_extractor.')}
        hp={'input_dim':96,'embed_dim':128,'encoder':{'output_dims':128,'num_blocks':6,'attention_dim':256},
            'pool_type':'attention','ce':{'output_dims':30000,'weight':1.,'gamma':2},
            'triplet':{'margin':.3,'weight':.1},'center':{'weight':0.}}
        secondary_model=Model(hp)
        secondary_model.load_state_dict(backbone,strict=True)
        secondary_model.to(self.device).eval()
        cqt=CQTExtractor(sample_rate=16000,target_frames=83)
        cqt.cqt_impl.floor_db=-80.0
        class _SecondaryHost:
            pass
        host=_SecondaryHost()
        host.device=self.device
        host.model=secondary_model
        host.cqt=cqt
        host.checkpoint_hash=file_hash(v62_ckpt)
        host.preprocessing=dict(EXPECTED_PREPROCESSING,floor_db=-80.0)
        host.cache_dir=self.cache_dir
        host.load_wave=self.load_wave
        from neural_reranker import NeuralReranker
        self._cross_reranker=NeuralReranker(host,cnn_zip,residual=True,two_channel=True)
        return self._cross_reranker

    def search_wave(self,y,duration,query_kind='uploaded_humming',search_mode=None,top_k=5,cascade_k=None):
        songs_snapshot=list(self.songs.values())
        if not songs_snapshot:
            if self.indexing_status.get('active'):
                raise ValueError(f"Đang lập chỉ mục kho nhạc ({self.indexing_status.get('done',0)}/{self.indexing_status.get('total',0)} bài). Vui lòng đợi vài giây.")
            raise ValueError('Kho nhạc đang chọn chưa có bài hát nào được nạp vào QBH Engine.')
        songs_by_id={s['song_id']:s for s in songs_snapshot}
        if duration<3:raise ValueError('Đoạn thu quá ngắn; hãy dùng tối thiểu 3 giây, tốt nhất 8–15 giây')
        if top_k is not None and (type(top_k) is not int or top_k<1):raise ValueError('Invalid top_k')
        mode=search_mode or self.search_mode
        if mode not in SEARCH_MODES:raise ValueError('Unknown search mode')
        cascade_k=CASCADE_CANDIDATES if cascade_k is None else cascade_k
        if type(cascade_k) is not int or cascade_k<1:
            raise ValueError('Top K trước DTW phải là số nguyên dương')
        neural=mode in NEURAL_MODES
        two_model_cnn=mode=='two_model_cnn'
        diverse=mode in DIVERSE_MODES
        started=time.perf_counter()
        if neural:
            reranker=getattr(self,'neural_residual' if diverse else 'neural_v7_stage4' if mode=='neural_v7_stage4_rrf' else mode,None)
            if reranker is None:
                raise ValueError('Hãy chọn encoder tương thích với chế độ CNN này')
            neural_query=reranker.encode(y,3.)
            query,qstarts=neural_query[2].numpy(),neural_query[3].tolist()
        else:
            query,qstarts=self.extract(y)
        cross_reranker=None
        cross_query=None
        if two_model_cnn:
            cross_reranker=self._get_cross_model_reranker()
            cross_query=cross_reranker.encode(y,3.)
        query_melody=None
        if mode!='embedding' and not neural and not two_model_cnn:
            query_hash=hashlib.sha256(np.asarray(y,dtype=np.float32).tobytes()).hexdigest()
            query_melody=self.melody_cache.get(query_hash,lambda:y,query=True)
        encoded=time.perf_counter();results=[]
        embedding_scores={};melody_scores={};vocal_scores={}
        for song in songs_snapshot:
            similarities=np.clip(query@song['embeddings'].T,-1.,1.)
            local=local_similarity_score(similarities,self.local_reduction,self.bpwr_pairs)
            if self.is_v6:local=self.local_weight*local+(1.-self.local_weight)*float(similarities.max())
            qi,ri=np.unravel_index(int(similarities.argmax()),similarities.shape)
            start=float(song['starts'][ri]);end=min(song['duration'],start+10.)
            item={'song_id':song['song_id'],'title':song['title'],'catalog_track_id':song.get('catalog_track_id'),'local_score':local,
                            'global_score':float(similarities.max()),'match_start':start,'match_end':end,
                            'query_match_start':qstarts[qi],'audio_url':'/audio/'+song['song_id'],
                            'embedding_score':local,'alignment':None,'vocal_available':'vocal_embeddings' in song}
            embedding_scores[song['song_id']]=local
            results.append(item)
        # Retrieve with the unchanged v3 scorer before any reference DTW/CNN work.
        if (mode=='cascade' or neural or two_model_cnn):
            results.sort(key=lambda row:(-row['embedding_score'],row['song_id']))
            results=results[:cascade_k]
            for rank,item in enumerate(results,1):item['first_stage_rank']=rank
        melody_candidates_scored=0
        cnn_cache_misses=0
        cnn_reference_seconds=cnn_score_seconds=0.
        for item in results:
            song=songs_by_id[item['song_id']]
            if mode!='embedding' and not neural and not two_model_cnn:
                melody_candidates_scored+=1
                if 'melody' not in song:
                    song['melody']=self.melody_cache.get(song['sha256'],lambda:self.load_wave(song['path'])[0])
                alignment=align_melody(query_melody,song['melody'])
                if 'vocal_melody' in song and self.info.get('vocal_songs')==len(songs_snapshot):
                    vocal_alignment=align_melody(query_melody,song['vocal_melody'])
                    if vocal_alignment.get('available') and (not alignment.get('available') or vocal_alignment['score']>alignment['score']):
                        alignment={**vocal_alignment,'source':'vocal'}
                if alignment.get('available'):
                    alignment.setdefault('source','mix_harmonic')
                    item['alignment']=alignment;item['melody_score']=alignment['score']
                    melody_scores[song['song_id']]=alignment['score']
                    item['match_start']=min(song['duration'],alignment['start'])
                    item['match_end']=min(song['duration'],alignment['end'])
            if neural:
                cnn_cache_misses+=not reranker.cache_path(song).is_file()
                reference_started=time.perf_counter()
                reference=reranker.reference(song)
                score_started=time.perf_counter()
                if diverse:
                    score,start,query_start=reranker.score(
                        neural_query,reference,window_limit=DIVERSE_WINDOWS,
                        overlap_penalty=WINDOW_OVERLAP_PENALTY)
                elif mode in {'neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_stage4_rrf','neural_v7_finetuned'}:
                    score,start,query_start=reranker.score(
                        neural_query,reference,overlap_penalty=reranker.overlap_penalty)
                else:
                    score,start,query_start=reranker.score(neural_query,reference)
                cnn_reference_seconds+=score_started-reference_started
                cnn_score_seconds+=time.perf_counter()-score_started
                item.update(neural_score=score,match_start=start,
                            match_end=min(song['duration'],start+10.),query_match_start=query_start)
            if two_model_cnn:
                cnn_cache_misses+=not cross_reranker.cache_path(song).is_file()
                reference_started=time.perf_counter()
                reference=cross_reranker.reference(song)
                score_started=time.perf_counter()
                score,start,query_start=cross_reranker.score(
                    cross_query,reference,overlap_penalty=cross_reranker.overlap_penalty)
                cnn_reference_seconds+=score_started-reference_started
                cnn_score_seconds+=time.perf_counter()-score_started
                item.update(neural_score=score,match_start=start,
                            match_end=min(song['duration'],start+10.),query_match_start=query_start)
            if mode!='cascade' and not neural and not two_model_cnn and 'vocal_embeddings' in song:
                vsim=np.clip(query@song['vocal_embeddings'].T,-1.,1.)
                item['vocal_embedding_score']=local_similarity_score(vsim,self.local_reduction,self.bpwr_pairs)
                if self.is_v6:item['vocal_embedding_score']=self.local_weight*item['vocal_embedding_score']+(1.-self.local_weight)*float(vsim.max())
                vocal_scores[song['song_id']]=item['vocal_embedding_score']
        # A partially prepared vocal gallery must not give indexed songs a ranking bonus.
        branches={'embedding':embedding_scores}
        if melody_scores:branches['melody']=melody_scores
        if mode=='melody' and not melody_scores:
            raise ValueError('Không đủ giai điệu có cao độ rõ để căn chỉnh. Hãy thử chế độ model hoặc thu lại.')
        if len(vocal_scores)==len(self.songs):branches['vocal']=vocal_scores
        if mode in FUSION_MODES:
            # Both rankings cover the same shortlist. Keep the CNN's chosen timestamp.
            fusion=reciprocal_rank_fusion({
                'embedding':{item['song_id']:item['embedding_score'] for item in results},
                'cnn':{item['song_id']:item['neural_score'] for item in results},
            },k=NEURAL_RRF_K)
        elif mode=='hybrid':
            fusion=reciprocal_rank_fusion(branches,{'embedding':1.,'melody':1.,'vocal':.5})
        rerank_fallback=mode=='cascade' and not melody_scores
        for item in results:
            sid=item['song_id']
            if mode in FUSION_MODES:
                score=fusion[sid]
            elif neural or two_model_cnn:
                score=item['neural_score']
            elif mode=='embedding' or rerank_fallback:
                score=item['embedding_score']
            elif mode in {'melody','cascade'}:
                score=item.get('melody_score',-1.)
            else:
                score=fusion[sid]
            item['rank_score']=score
            # For clients predating branch scores, preserve local_score as backbone cosine.
            clip_seconds=min(30.,max(1.,item['match_end']-item['match_start']))
            item['excerpt_url']=f'/clip/{sid}?start={item["match_start"]:.3f}&duration={clip_seconds:.3f}'
        results.sort(key=lambda row:(-row['rank_score'],row['song_id']))
        return {'results':results if top_k is None else results[:top_k],'library_size':len(songs_snapshot),'corpus_source':self.corpus_source,'query_seconds':round(duration,3),
                'search_mode':mode,'active_branches':list(branches) if mode=='hybrid' else
                    ['embedding']+(['melody'] if melody_scores else []) if mode=='cascade' else ['embedding','cnn_stage5'] if two_model_cnn else ['embedding',mode] if neural else [mode],
                'candidates_scored':len(results),
                'embedding_candidates_scored':len(embedding_scores),
                'melody_candidates_scored':melody_candidates_scored,
                'neural_candidates_scored':len(results) if (neural or two_model_cnn) else 0,
                'cnn_cache_misses':cnn_cache_misses,
                'cnn_reference_seconds':round(cnn_reference_seconds,3),
                'cnn_score_seconds':round(cnn_score_seconds,3),
                'shortlist_size':len(results) if (mode=='cascade' or neural or two_model_cnn) else None,
                'cascade_k':cascade_k if (mode=='cascade' or neural or two_model_cnn) else None,
                'rerank_fallback':rerank_fallback,
                'local_reduction':self.local_reduction,
                'embedding_scorer':self.embedding_scorer or self.local_reduction,
                'model_label':self.info.get('label','Model v3'),
                'query_chunks':len(query),'query_kind':query_kind,
                'query_pitch_coverage':float(query_melody['pitch_coverage']) if query_melody is not None else None,
                'latency':{'encode_seconds':round(encoded-started,3),
                           'search_seconds':round(time.perf_counter()-encoded,3)},
                'single_song_notice':len(self.songs)==1,'rejection_threshold_calibrated':False}

    def search_bytes(self,data,search_mode=None,query_options=None,cascade_k=None):
        y,duration=self.load_wave(BytesIO(data),max_seconds=120)
        processed,processing=process_query(y,query_options)
        result=self.search_wave(processed,len(processed)/16000,search_mode=search_mode,top_k=None,cascade_k=cascade_k)
        result['full_ranking']=result['results']
        result['results']=result['full_ranking'][:5]
        result['top20_results']=result['full_ranking'][:20]
        result['coarse_top20']=sorted(
            (item for item in result['full_ranking'] if item.get('first_stage_rank',21)<=20),
            key=lambda item:item['first_stage_rank'])
        result['coarse_top20']=[
            {key:item[key] for key in ('song_id','title','first_stage_rank','embedding_score')}
            for item in result['coarse_top20']]
        result['query_processing']=processing
        result['ranking_diagnostics']={
            'top1_top2_margin':(result['results'][0]['rank_score']-result['results'][1]['rank_score'])
                               if len(result['results'])>1 else None,
            'vocal_songs':self.info['vocal_songs'],
            'vocal_ranking_enabled':'vocal' in result['active_branches'],
            'pitch_coverage':result['query_pitch_coverage'],
            'calibrated':False,
        }
        # Snapshot the server's own ranking, model and gallery, never client-provided scores.
        search_id=self.feedback.remember(y,processed,json.loads(json.dumps(result)),
                                       self.library(),json.loads(json.dumps(self.info)))
        result['search_id']=search_id
        result['processed_audio_url']='/query-preview/'+search_id
        result['feedback_songs']=[{'song_id':s['song_id'],'title':s['title']} for s in self.library()]
        del result['full_ranking']
        return result

    def self_test(self):
        songs_snapshot=list(self.songs.values())
        if not songs_snapshot:
            raise ValueError('Kho nhạc đang chọn chưa có bài hát nào để chạy Self-test.')
        song=songs_snapshot[0]
        y,duration=self.load_wave(song['path'])
        start=min(30.,max(0.,duration-10.))
        clip=y[round(start*16000):round((start+10)*16000)]
        return self.search_wave(clip,len(clip)/16000,'original_audio_pipeline_check',search_mode='embedding')

    def clip(self,song_id,start,duration):
        if song_id not in self.songs:raise ValueError('Không có bài hát')
        if not math.isfinite(start) or not math.isfinite(duration) or start<0 or duration<=0 or duration>30:
            raise ValueError('Khoảng audio không hợp lệ')
        y,_=self.load_wave(self.songs[song_id]['path'])
        data=y[round(start*16000):round((start+duration)*16000)]
        if len(data)==0:raise ValueError('Đoạn nằm ngoài bài hát')
        output=BytesIO();sf.write(output,data,16000,format='WAV',subtype='PCM_16');return output.getvalue()

    def add_song(self,name,data):
        name=Path(name.replace('\\','/')).name
        suffix=Path(name).suffix.lower()
        if suffix not in AUDIO_EXTENSIONS:raise ValueError('Thêm bài bằng MP3/WAV/FLAC/OGG/M4A')
        self.load_wave(BytesIO(data))
        import re
        stem=re.sub(r'[^\w .()-]','_',Path(name).stem,flags=re.UNICODE).strip(' .') or 'song'
        sha=hashlib.sha256(data).hexdigest()
        if any(song['sha256']==sha for song in self.songs.values()):return self.library()
        target=ROOT/'library'/f'{stem}-{sha[:8]}{suffix}'
        target.write_bytes(data)
        try:return self.rebuild()
        except Exception:
            target.unlink(missing_ok=True)
            raise
