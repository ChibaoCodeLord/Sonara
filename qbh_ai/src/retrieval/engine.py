from src.config.paths import DATA_ROOT, ROOT
from pathlib import Path
from io import BytesIO
import hashlib
import json
import logging
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import torch
import torch.nn.functional as F
import soundfile as sf
import librosa
from src.models.backbone import Model, AudioPreprocessor, CQTExtractor
from src.audio.melody import F0ContourCache, MelodyCache, _subsequence_path, align_melody, extract_yin_f0, reciprocal_rank_fusion, score_f0_contour_sdtw
from src.audio.query_processing import process_query
from src.retrieval.feedback import FeedbackStore
from src.retrieval.scalable_index import ScalableTwoStageIndex, build_diag_slope_tables, score_v8_batch_torch, score_v8_pair_fast, score_v8_pair_torch

AUDIO_EXTENSIONS={'.mp3','.wav','.flac','.ogg','.m4a'}
DIVERSE_MODES=('neural_residual_diverse','neural_residual_rrf')
FUSION_MODES=('neural_residual_rrf','neural_v7_stage4_rrf')
NEURAL_MODES=('neural','neural_residual','neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_stage4_rrf','neural_v7_finetuned',*DIVERSE_MODES)
SEARCH_MODES=('v8_sota','embedding','melody','hybrid','cascade','two_model_cnn',*NEURAL_MODES)
DIVERSE_WINDOWS=6
WINDOW_OVERLAP_PENALTY=.15
NEURAL_RRF_K=10.
CASCADE_CANDIDATES=20
V8_SHORTLIST_K=200
V8_HNSW_SONG_THRESHOLD=1000
V8_STAGE2_MULTISHIFT_TOP=10


def resolve_v8_shortlist_k(cascade_k, num_songs, is_cuda=False, has_vocal=False):
    """Respect Admin-selected K; otherwise pick an optimal K for the gallery size."""
    n = max(1, int(num_songs))
    if cascade_k is not None:
        return max(1, min(int(cascade_k), n))
    if n <= 500:
        return min(n, 100 if has_vocal else 120)
    if n < 3000:
        return min(n, 120 if (is_cuda and has_vocal) else 150 if is_cuda else 100)
    return min(n, 120 if has_vocal else 150)
EXPECTED_PREPROCESSING={'version':'coverhunter_official_log_v2_chunk_mask','sample_rate':16000,
    'chunk_seconds':10.0,'hop_seconds':3.0,'n_bins':96,'hop_size':.04,
    'mean_size':3,'target_frames':83,'floor_db':None,'magnitude_eps':1e-9}
_V8_DIAG_KERNELS={}
_FFMPEG_BIN=False


def _find_ffmpeg():
    global _FFMPEG_BIN
    if _FFMPEG_BIN is not False:
        return _FFMPEG_BIN
    exe=shutil.which('ffmpeg')
    if exe:
        _FFMPEG_BIN=exe
        return exe
    winget_root=Path.home()/'AppData/Local/Microsoft/WinGet/Packages'
    if winget_root.is_dir():
        for match in winget_root.glob('Gyan.FFmpeg*/**/ffmpeg.exe'):
            if match.is_file():
                _FFMPEG_BIN=str(match)
                return _FFMPEG_BIN
    _FFMPEG_BIN=None
    return None


def _decode_with_ffmpeg(source):
    ffmpeg=_find_ffmpeg()
    if not ffmpeg:
        raise ValueError('Không đọc được audio (thiếu ffmpeg để giải mã định dạng trình duyệt).')

    def _run_ffmpeg(input_arg,input_bytes=None):
        cmd=[ffmpeg,'-hide_banner','-loglevel','error','-i',str(input_arg),'-f','wav','-ac','1','-ar','16000','pipe:1']
        proc=subprocess.run(cmd,input=input_bytes,capture_output=True,timeout=25)
        if proc.returncode!=0 or not proc.stdout:
            return None
        try:
            y,sr=sf.read(BytesIO(proc.stdout),dtype='float32',always_2d=True)
            return (y,sr) if len(y)>0 else None
        except Exception:
            return None

    if isinstance(source,BytesIO):
        raw_bytes=source.getvalue()
        decoded=_run_ffmpeg('pipe:0',input_bytes=raw_bytes)
        if decoded is None:
            # Containers like MP4/M4A with trailing moov atom require a seekable file.
            tmp_path=None
            try:
                with tempfile.NamedTemporaryFile(suffix='.bin',delete=False) as tf:
                    tf.write(raw_bytes)
                    tmp_path=tf.name
                decoded=_run_ffmpeg(tmp_path)
            finally:
                if tmp_path:
                    try:os.unlink(tmp_path)
                    except OSError:pass
    else:
        decoded=_run_ffmpeg(source)
    if decoded is None:
        raise ValueError('Không đọc được audio. Hãy dùng WAV, MP3 hoặc FLAC.')
    return decoded


def _get_v8_diagonal_kernels(lengths=(8,16)):
    out={}
    for L in lengths:
        L=int(L)
        if L not in _V8_DIAG_KERNELS:
            slopes=[1.0,0.8,1.25] if L>=5 else [1.0]
            W=int(round(max(slopes)*(L-1)))+1
            mats=[]
            for s in slopes:
                mat=torch.zeros((L,W),dtype=torch.float32)
                for i in range(L):
                    col=min(W-1,int(round(s*i)))
                    mat[i,col]=1.0/float(L)
                mats.append(mat)
            _V8_DIAG_KERNELS[L]=torch.stack(mats,dim=0).unsqueeze(1)
        out[L]=_V8_DIAG_KERNELS[L]
    return out


def _shift_cqt_semitones(cqts,shift):
    if shift==0:return cqts
    shifted=[]
    for c in cqts:
        floor_val=c.amin(dim=1,keepdim=True)
        sc=torch.roll(c,shifts=int(shift),dims=1)
        if shift>0:sc[:,:shift,:]=floor_val
        elif shift<0:sc[:,shift:,:]=floor_val
        shifted.append(sc)
    return shifted


def _v8_score_pair(q_global,q_local,ref_global,ref_local,ref_starts,ref_duration,lengths=(8,16),local_frames=41):
    g_sims=np.clip(q_global.astype(np.float32)@ref_global.astype(np.float32).T,-1.0,1.0)
    qi_g,ri_g=np.unravel_index(int(g_sims.argmax()),g_sims.shape)
    global_max=float(g_sims[qi_g,ri_g])

    sim=np.clip(q_local.astype(np.float32)@ref_local.astype(np.float32).T,-1.0,1.0)
    max_per_q=sim.max(axis=1)
    if len(max_per_q)>4:
        k=max(1,int(round(0.85*len(max_per_q))))
        q85=float(np.partition(max_per_q,-k)[-k:].mean())
    else:
        q85=float(max_per_q.mean())

    kernels=_get_v8_diagonal_kernels(lengths)
    Tq,Tr=sim.shape
    sim_t=torch.from_numpy(np.ascontiguousarray(sim,dtype=np.float32)).unsqueeze(0).unsqueeze(0)
    diag_vals=[]
    best_r_frame=None
    best_q_frame=None
    for L in sorted(kernels.keys()):
        kernel=kernels[L]
        if Tq>=L and Tr>=kernel.shape[-1]:
            conv_out=F.conv2d(sim_t,kernel)
            best_sh=conv_out.amax(dim=(1,3)).squeeze(0)
            n_sh=len(best_sh)
            if n_sh>2:
                k_sh=max(1,int(round(0.80*n_sh)))
                diag_vals.append(float(torch.topk(best_sh,k=k_sh).values.mean().item()))
            else:
                diag_vals.append(float(best_sh.mean().item()))
            flat_idx=int(conv_out.argmax().item())
            _, _, q_pos, r_pos=np.unravel_index(flat_idx,conv_out.shape)
            best_q_frame=int(q_pos)
            best_r_frame=int(r_pos)
    if not diag_vals:
        diag_shingle=q85
    elif len(diag_vals)==2:
        diag_shingle=float(0.60*diag_vals[0]+0.40*diag_vals[1])
    else:
        diag_shingle=float(np.mean(diag_vals))

    fused_diag=float(0.50*q85+0.30*diag_shingle+0.20*global_max)
    v8_sota=float(0.70*diag_shingle+0.30*fused_diag)

    if best_r_frame is not None and len(ref_starts)>0:
        chunk_idx=min(len(ref_starts)-1,best_r_frame//max(1,local_frames))
        sub_offset=((best_r_frame%max(1,local_frames))/max(1,local_frames))*10.0
        match_start=min(max(0.0,float(ref_duration)-1.0),float(ref_starts[chunk_idx])+sub_offset)
        q_chunk=min(max(0,best_q_frame//max(1,local_frames)),max(0,len(q_global)-1))
    else:
        match_start=float(ref_starts[ri_g]) if len(ref_starts) else 0.0
        q_chunk=int(qi_g)
    return v8_sota,diag_shingle,fused_diag,q85,global_max,match_start,q_chunk

_FILE_HASH_LOCK = threading.Lock()
_FILE_HASH_MAP = None
_FILE_HASH_DIRTY = False


def _file_hash_cache_path():
    return DATA_ROOT / '.cache' / 'file_hashes_v1.json'


def _load_file_hash_map():
    global _FILE_HASH_MAP
    if _FILE_HASH_MAP is not None:
        return _FILE_HASH_MAP
    path = _file_hash_cache_path()
    loaded = {}
    if path.is_file():
        try:
            raw = json.loads(path.read_text(encoding='utf-8'))
            if isinstance(raw, dict):
                loaded = raw
        except Exception:
            loaded = {}
    _FILE_HASH_MAP = loaded
    return _FILE_HASH_MAP


def flush_file_hash_cache():
    global _FILE_HASH_DIRTY
    with _FILE_HASH_LOCK:
        if not _FILE_HASH_DIRTY or _FILE_HASH_MAP is None:
            return
        cache_path = _file_hash_cache_path()
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_path.with_suffix('.tmp')
        tmp.write_text(json.dumps(_FILE_HASH_MAP, ensure_ascii=False), encoding='utf-8')
        tmp.replace(cache_path)
        _FILE_HASH_DIRTY = False


def file_hash(path):
    global _FILE_HASH_DIRTY
    p = Path(path).resolve()
    st = p.stat()
    key = str(p)
    sig = [int(st.st_size), int(st.st_mtime_ns)]
    with _FILE_HASH_LOCK:
        cache = _load_file_hash_map()
        hit = cache.get(key)
        if isinstance(hit, list) and len(hit) == 3 and hit[0] == sig[0] and hit[1] == sig[1] and isinstance(hit[2], str):
            return hit[2]
    digest = hashlib.sha256()
    with p.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    hex_val = digest.hexdigest()
    with _FILE_HASH_LOCK:
        cache = _load_file_hash_map()
        cache[key] = [sig[0], sig[1], hex_val]
        _FILE_HASH_DIRTY = True
    return hex_val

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
    def __init__(self,checkpoint=None,device=None,search_mode='v8_sota',stem_root=None,feedback_root=None,corpus_source='demo_library',defer_rebuild=False):
        started=time.perf_counter()
        if search_mode not in SEARCH_MODES:raise ValueError('Unknown search mode')
        self.search_mode=search_mode
        self.corpus_source=corpus_source if corpus_source in {'demo_library','catalog'} else 'demo_library'
        self._rebuild_lock=threading.Lock()
        self._rebuild_cancel=threading.Event()
        self._bg_thread=None
        self._cross_reranker=None
        self.v8_index=None
        self.v8_vocal_index=None
        self.indexing_status={'active':False,'phase':'idle','corpus_source':self.corpus_source,'done':0,'total':0,'percent':0,'current':'','embedded_new':0,'cached_reused':0,'failed_count':0,'failed':[],'elapsed_seconds':0.0,'error':None}
        self.stem_root=Path(stem_root) if stem_root else DATA_ROOT/'stems'
        self.melody_cache=MelodyCache(DATA_ROOT/'.cache/melody')
        self.f0_cache=F0ContourCache(DATA_ROOT/'.cache/f0_v2')
        _subsequence_path(np.ones((5,10),dtype=np.float32)*0.5,0.05)
        self.feedback=FeedbackStore(feedback_root if feedback_root is not None else DATA_ROOT/'feedback')
        if checkpoint is None:
            preferred=next((base/name for base in (DATA_ROOT,ROOT) for name in (
                'checkpoints/qbh_final_v8_finetune_best.pth',
                'checkpoints/qbh_final_v8_seed123_best.pth',
                'checkpoints/qbh_final_v8_base_best.pth',
                'checkpoints/qbh_final_v6_2_best.pth',
                'qbh_v4.zip',
                'checkpoints/qbh_v3_inference.pt',
                'qbh_v3.zip',
            ) if (base/name).is_file()),None)
            if preferred is not None:checkpoint=preferred
            else:
                candidates=[p for base in (DATA_ROOT,ROOT) for p in base.glob('best*') if p.suffix.lower() in {'.pth','.pt','.zip'}]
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
        cfg=checkpoint.get('run_contract',{}).get('config',{})
        pipeline=cfg.get('pipeline')
        profiles={
            'qbh_final_v6_1':('QBH v6.1',.5,'0.5 local MaxMean + 0.5 global max'),
            'qbh_final_v6_2':('QBH v6.2',.75,'0.75 local MaxMean + 0.25 global max'),
        }
        self.is_v6=pipeline in profiles
        self.is_v7=pipeline=='qbh_final_v7_final'
        self.is_v8=pipeline=='qbh_final_v8_2x_41f_256d'
        self.input_layer=cfg.get('input_layer','conv2d') if (self.is_v6 or self.is_v7 or self.is_v8) else 'conv2d'
        self.embedding_dim=int(cfg.get('embedding_dim',128)) if (self.is_v6 or self.is_v7 or self.is_v8) else 128
        self.local_frames=int(cfg.get('local_frames',41 if self.input_layer=='conv2d2' else 20))
        self.shingle_lengths=tuple(int(x) for x in cfg.get('shingle_lengths',(8,16) if self.is_v8 else (4,8)))
        self.test_pitch_shifts=tuple(int(x) for x in cfg.get('test_pitch_shifts',(-1,0,1) if self.is_v8 else (0,)))
        self.model_label,self.local_weight,self.embedding_scorer=profiles.get(pipeline,('Model v3',1.,None))
        if self.is_v7:
            self.model_label='QBH v7 · MaxMean đối chiếu'
        elif self.is_v8:
            self.model_label='QBH v8 · Diagonal Shingle (256D)'
            self.embedding_scorer='0.70 diag_shingle + 0.30 fused_diag'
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
        hp={'input_dim':96,'embed_dim':128,'encoder':{'output_dims':128,'num_blocks':6,'attention_dim':256,'input_layer':self.input_layer},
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
        if self.embedding_dim!=128 and 'local_projection.weight' in state and 'global_projection.weight' in state:
            self.local_projection=torch.nn.Linear(128,self.embedding_dim)
            self.global_projection=torch.nn.Linear(128,self.embedding_dim)
            self.local_projection.load_state_dict({'weight':state['local_projection.weight'],'bias':state['local_projection.bias']},strict=True)
            self.global_projection.load_state_dict({'weight':state['global_projection.weight'],'bias':state['global_projection.bias']},strict=True)
            self.local_projection.to(self.device).eval()
            self.global_projection.to(self.device).eval()
            self.has_v8_projections=True
        else:
            self.local_projection=torch.nn.Identity()
            self.global_projection=torch.nn.Identity()
            self.embedding_dim=128
            self.has_v8_projections=False
        self.cache_schema={'input_layer':self.input_layer,'embedding_dim':self.embedding_dim,'local_frames':self.local_frames} if (self.is_v8 or self.has_v8_projections or self.input_layer!='conv2d') else None
        self.prep=AudioPreprocessor(sample_rate=16000,chunk_duration=10.,hop_duration=3.)
        self.cqt=CQTExtractor(sample_rate=16000,target_frames=83)
        self.cqt.cqt_impl.floor_db=self.preprocessing['floor_db']
        self.info={'checkpoint':self.checkpoint.name,'schema_version':schema,'epoch':checkpoint.get('epoch'),
                   'validation_mrr':checkpoint.get('best_val_mrr',checkpoint.get('best_mrr')),'label':self.model_label,'pipeline':pipeline,'embedding_scorer':self.embedding_scorer or self.local_reduction,'device':str(self.device),
                   'loaded_tensors':len(backbone)+(4 if self.has_v8_projections else 0),'checkpoint_sha256':self.checkpoint_hash,
                   'input_layer':self.input_layer,'embedding_dim':self.embedding_dim,'local_frames':self.local_frames,
                   'shingle_lengths':list(self.shingle_lengths),'test_pitch_shifts':list(self.test_pitch_shifts),
                   'local_reduction':self.local_reduction,'bpwr_pairs':self.bpwr_pairs,
                   'search_mode':search_mode,'corpus_source':self.corpus_source,
                   'cascade_candidates':V8_SHORTLIST_K if self.is_v8 else CASCADE_CANDIDATES,
                   'v8_shortlist_k':V8_SHORTLIST_K if self.is_v8 else None,
                   'v8_index_backend':'pending' if self.is_v8 else None,
                   'melody_contract':self.melody_cache.extractor.contract,
                   'alignment_policy':'slope_bounded_subsequence_v1_pitch_coverage_0.1',
                   'preprocessing':self.preprocessing,
                   'vocal_songs':0,
                   'vocal_ranking_enabled':False}
        self.cache_dir=DATA_ROOT/'.cache/embeddings';self.cache_dir.mkdir(parents=True,exist_ok=True)
        (DATA_ROOT/'library').mkdir(parents=True,exist_ok=True)
        (DATA_ROOT/'catalog_library').mkdir(parents=True,exist_ok=True)
        self.neural=self.neural_residual=self.neural_hard_negatives=self.neural_stage4=self.neural_stage5=None
        if self.info.get('pipeline')=='qbh_final_v6_2':
            for mode, filename in (('neural','cnn.zip'),('neural_residual','cnn_res.zip'),
                                   ('neural_hard_negatives','cnn_hard_negatives.zip'),('neural_stage4','cnn_stage4.zip'),('neural_stage5','cnn_stage5.zip')):
                archive=DATA_ROOT/'checkpoints'/filename
                if archive.is_file():
                    try:
                        from src.models.neural_reranker import NeuralReranker
                        setattr(self,mode,NeuralReranker(
                            self,archive,residual=mode!='neural',
                            training_snapshot=mode=='neural_hard_negatives',two_channel=mode in {'neural_stage4','neural_stage5'}))
                    except Exception as error:
                        print(f'{filename} unavailable: {error}',flush=True)
        self.neural_v7_stage4=None
        archive=DATA_ROOT/'checkpoints/cnn_stage4.zip'
        if (self.is_v7 or self.is_v8) and archive.is_file():
            try:
                from src.models.neural_reranker import NeuralReranker
                self.neural_v7_stage4=NeuralReranker(self,archive,two_channel=True,experimental_v7=True)
            except Exception as error:
                print(f'v7 + Stage 4 unavailable: {error}',flush=True)
        self.neural_v7_finetuned=None
        finetuned=DATA_ROOT/'checkpoints/cnn_stage4_v7.zip'
        if (self.is_v7 or self.is_v8) and finetuned.is_file():
            try:
                from src.models.neural_reranker import NeuralReranker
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
        self.info['two_model_cnn_available']=(DATA_ROOT/'checkpoints/qbh_final_v6_2_best.pth').is_file() and (DATA_ROOT/'checkpoints/cnn_stage5.zip').is_file()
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
        except Exception:
            y,sr=_decode_with_ffmpeg(source)
        if len(y)==0 or not np.isfinite(y).all():raise ValueError('Audio rỗng hoặc NaN/Inf')
        duration=len(y)/sr
        if duration>max_seconds:raise ValueError(f'Audio vượt quá {max_seconds} giây')
        y=y.mean(axis=1)
        if sr!=16000:y=librosa.resample(y,orig_sr=sr,target_sr=16000)
        peak=float(np.max(np.abs(y)))
        if peak<=1e-6:raise ValueError('Audio im lặng; hãy kiểm tra micro hoặc chọn file khác')
        y=y/max(.001,peak)*.999
        return np.asarray(y,dtype='float32'),duration

    def _chunk_starts(self,y):
        if len(y)<=160000:return [0.]
        starts=[i/16000 for i in range(0,len(y)-160000+1,48000)]
        final=(len(y)-160000)/16000
        if final>starts[-1]:starts.append(final)
        return starts

    def extract_cqts(self,y):
        chunks=self.prep.slice_into_chunks(y)
        starts=self._chunk_starts(y)
        assert len(chunks)==len(starts)
        return [self.cqt.extract(c) for c in chunks],starts

    def encode_cqt_list(self,cqt_list):
        global_feats=[];local_feats=[]
        with torch.inference_mode():
            for offset in range(0,len(cqt_list),16):
                cqts=torch.stack(cqt_list[offset:offset+16])
                frames=self.model.encode_frames(cqts[:,0].transpose(1,2).to(self.device))
                pooled=self.model._pool_layer(frames)
                g_vec=F.normalize(self.global_projection(pooled.float()),dim=-1)
                l_vec=F.normalize(self.local_projection(frames.float()),dim=-1)
                if not torch.isfinite(g_vec).all() or not torch.isfinite(l_vec).all():
                    raise ValueError('Embedding NaN/Inf')
                global_feats.append(g_vec.cpu().numpy())
                local_feats.append(l_vec.reshape(-1,self.embedding_dim).cpu().numpy().astype(np.float16))
        return np.concatenate(global_feats),np.concatenate(local_feats)

    def extract(self,y):
        cqt_list,starts=self.extract_cqts(y)
        g_np,_=self.encode_cqt_list(cqt_list)
        return g_np,starts

    def extract_v8(self,y,pitch_shifts=(0,)):
        base_cqts,starts=self.extract_cqts(y)
        shifts = tuple(int(sh) for sh in pitch_shifts)
        if self.device.type == 'cuda' and len(shifts) > 1:
            # Shift-major order keeps each variant's consecutive windows together.
            windows = [c for sh in shifts for c in _shift_cqt_semitones(base_cqts, sh)]
            global_feats, local_feats = self.encode_cqt_list(windows)
            global_groups = np.split(global_feats, len(shifts))
            local_groups = np.split(local_feats.astype(np.float32), len(shifts))
            return dict(zip(shifts, zip(global_groups, local_groups))), starts
        out={}
        for sh in shifts:
            shifted=_shift_cqt_semitones(base_cqts,int(sh))
            g_np,l_np=self.encode_cqt_list(shifted)
            out[int(sh)]=(g_np,l_np.astype(np.float32))
        return out,starts

    def _load_catalog_manifest(self):
        manifest_path=DATA_ROOT/'catalog_library'/'catalog_manifest.json'
        if not manifest_path.is_file():return {}
        try:
            data=json.loads(manifest_path.read_text(encoding='utf-8'))
            return data if isinstance(data,dict) else {}
        except Exception:
            return {}

    def _make_v8_indices(self):
        if not self.is_v8:
            return None,None
        memmap_dir=DATA_ROOT/'.cache'/'v8_memmap'/self.corpus_source/self.checkpoint_hash[:12]
        v8_idx=ScalableTwoStageIndex(
            memmap_dir,dimension=self.embedding_dim,shingle_lengths=self.shingle_lengths,
            hnsw_threshold=V8_HNSW_SONG_THRESHOLD,
        )
        v8_vocal_idx=ScalableTwoStageIndex(
            memmap_dir/'vocal',dimension=self.embedding_dim,shingle_lengths=self.shingle_lengths,
            hnsw_threshold=V8_HNSW_SONG_THRESHOLD,
        )
        return v8_idx,v8_vocal_idx

    def _finalize_v8_indices(self,v8_idx,v8_vocal_idx,songs_map,prev_v8_idx=None,prev_v8_vocal_idx=None,warm_only_sids=None,exclude_sids=None):
        if v8_idx is not None:
            if v8_idx.song_count>0:
                v8_idx.build()
                if prev_v8_idx is not None:
                    v8_idx.inherit_caches(prev_v8_idx,exclude_sids=exclude_sids)
                if warm_only_sids is None or warm_only_sids:
                    v8_idx.preload_ram_cache(only_sids=warm_only_sids)
                    if self.device.type=='cuda':
                        v8_idx.preload_cuda_cache(self.device,songs_map,'embeddings',only_sids=warm_only_sids)
            else:
                v8_idx=None
        if v8_vocal_idx is not None and v8_vocal_idx.song_count>0:
            v8_vocal_idx.build()
            if prev_v8_vocal_idx is not None:
                v8_vocal_idx.inherit_caches(prev_v8_vocal_idx,exclude_sids=exclude_sids)
            if warm_only_sids is None or warm_only_sids:
                v8_vocal_idx.preload_ram_cache(only_sids=warm_only_sids)
                if self.device.type=='cuda':
                    v8_vocal_idx.preload_cuda_cache(self.device,songs_map,'vocal_embeddings',only_sids=warm_only_sids)
        else:
            v8_vocal_idx=None
        return v8_idx,v8_vocal_idx

    def _rebuild_v8_from_songs(self,songs_map,prev_v8_idx=None,prev_v8_vocal_idx=None,warm_only_sids=None,exclude_sids=None):
        if not self.is_v8:
            return None,None
        v8_idx,v8_vocal_idx=self._make_v8_indices()
        for sid,song in songs_map.items():
            starts=song.get('starts') or []
            emb=song.get('embeddings')
            if v8_idx is not None and emb is not None:
                expected_frames=len(starts)*self.local_frames
                v8_idx.add_song(sid,emb,local_embeddings=song.get('local_embeddings'),expected_local_frames=expected_frames)
            v_emb=song.get('vocal_embeddings')
            v_starts=song.get('vocal_starts') or []
            if v8_vocal_idx is not None and v_emb is not None and len(v_starts):
                v8_vocal_idx.add_song(sid,v_emb,local_embeddings=song.get('vocal_local_embeddings'),expected_local_frames=len(v_starts)*self.local_frames)
        return self._finalize_v8_indices(
            v8_idx,v8_vocal_idx,songs_map,
            prev_v8_idx=prev_v8_idx,prev_v8_vocal_idx=prev_v8_vocal_idx,
            warm_only_sids=warm_only_sids,exclude_sids=exclude_sids,
        )

    def _index_single_path(self,path,manifest,v8_idx,v8_vocal_idx):
        sha=file_hash(path);song_id=sha[:20]
        cache_payload={'model':self.checkpoint_hash,'audio':sha,'preprocessing':self.preprocessing}
        if self.cache_schema is not None:cache_payload['v8']=self.cache_schema
        key=digest_json(cache_payload)
        cache=self.cache_dir/(key+'.npz')
        local_embeddings=None
        was_cached=False
        if cache.exists():
            try:
                with np.load(cache,allow_pickle=False) as saved:
                    embeddings=saved['embeddings'];starts=saved['starts'].tolist();duration=float(saved['duration'])
                    expected_frames=len(starts)*self.local_frames
                    if self.is_v8 and v8_idx is not None and v8_idx.has_valid_memmap(song_id,expected_frames):
                        local_embeddings=None
                    elif 'local_embeddings' in saved.files:
                        local_embeddings=saved['local_embeddings']
                if embeddings.ndim!=2 or embeddings.shape!=(len(starts),self.embedding_dim) or not np.isfinite(embeddings).all():
                    raise ValueError('Embedding cache lỗi: '+str(cache))
                if self.is_v8:
                    has_disk=v8_idx is not None and v8_idx.has_valid_memmap(song_id,len(starts)*self.local_frames)
                    has_mem=local_embeddings is not None and local_embeddings.ndim==2 and local_embeddings.shape==(len(starts)*self.local_frames,self.embedding_dim)
                    if not has_disk and not has_mem:
                        raise ValueError('Local V8 embedding cache lỗi: '+str(cache))
                was_cached=True
            except Exception:
                cache.unlink(missing_ok=True)
                local_embeddings=None
        if not cache.exists():
            print('Indexing:',path.name,flush=True)
            y,duration=self.load_wave(path)
            cqt_list,starts=self.extract_cqts(y)
            embeddings,local_embeddings=self.encode_cqt_list(cqt_list)
            temp=cache.with_suffix('.tmp')
            with temp.open('wb') as stream:
                save_kwargs={'embeddings':embeddings,'starts':np.array(starts),'duration':duration}
                if self.is_v8:save_kwargs['local_embeddings']=local_embeddings
                np.savez_compressed(stream,**save_kwargs)
            temp.replace(cache)
        if embeddings.ndim!=2 or embeddings.shape!=(len(starts),self.embedding_dim) or not np.isfinite(embeddings).all():
            raise ValueError('Embedding cache lỗi: '+str(cache))
        if self.is_v8:
            expected_frames=len(starts)*self.local_frames
            has_disk=v8_idx is not None and v8_idx.has_valid_memmap(song_id,expected_frames)
            has_mem=local_embeddings is not None and local_embeddings.ndim==2 and local_embeddings.shape==(expected_frames,self.embedding_dim)
            if not has_disk and not has_mem:
                raise ValueError('Local V8 embedding cache lỗi: '+str(cache))
            if v8_idx is not None:
                v8_idx.add_song(song_id,embeddings,local_embeddings=local_embeddings,expected_local_frames=expected_frames)
            local_embeddings=None
        meta=manifest.get(path.stem) or manifest.get(path.name) or {}
        inferred_track_id=meta.get('track_id') or (path.stem if self.corpus_source=='catalog' and len(path.stem)==24 and all(ch in '0123456789abcdefABCDEF' for ch in path.stem) else None)
        title=f"{meta['title']} — {meta['artist']}" if (meta.get('title') and meta.get('artist')) else (meta.get('title') or path.stem)
        entry={'song_id':song_id,'title':title,'catalog_track_id':inferred_track_id,'path':path,'sha256':sha,
               'embeddings':embeddings,'local_embeddings':local_embeddings,'starts':starts,'duration':duration}
        if self.search_mode not in {'embedding','v8_sota'}:
            entry['melody']=self.melody_cache.get(sha,lambda:self.load_wave(path)[0])
        # Only complete, hash-verified stems with the same timeline may be indexed.
        stem_directory=self.stem_root/sha
        stem_metadata=stem_directory/'stem.json';stem_audio=stem_directory/'vocals.wav'
        if stem_metadata.exists() and stem_audio.exists():
            try:
                smeta=json.loads(stem_metadata.read_text(encoding='utf-8'))
                if smeta.get('source_sha256')==sha and smeta.get('complete'):
                    stem_sha=file_hash(stem_audio)
                    if smeta.get('vocal_sha256')!=stem_sha:raise ValueError('Vocal stem hash mismatch: '+str(stem_audio))
                    stem_y=None
                    try:
                        stem_duration=float(sf.info(str(stem_audio)).duration)
                    except Exception:
                        stem_y,stem_duration=self.load_wave(stem_audio)
                    if abs(stem_duration-duration)<=.15:
                        override_key=smeta.get('cached_embedding_key') if smeta.get('model')=='htdemucs_restored' else None
                        if override_key and (self.cache_dir/(override_key+'.npz')).is_file():
                            stem_key=override_key
                        else:
                            stem_payload={'model':self.checkpoint_hash,'vocal':stem_sha,'preprocessing':self.preprocessing}
                            if self.cache_schema is not None:stem_payload['v8']=self.cache_schema
                            stem_key=digest_json(stem_payload)
                        stem_cache=self.cache_dir/(stem_key+'.npz')
                        stem_local=None
                        if stem_cache.exists():
                            try:
                                with np.load(stem_cache,allow_pickle=False) as saved:
                                    stem_embedding=saved['embeddings'];stem_starts=saved['starts'].tolist()
                                    expected_v_frames=len(stem_starts)*self.local_frames
                                    has_v_disk=self.is_v8 and v8_vocal_idx is not None and v8_vocal_idx.has_valid_memmap(song_id,expected_v_frames)
                                    if not has_v_disk and 'local_embeddings' in saved.files:
                                        stem_local=saved['local_embeddings']
                                if (stem_embedding.ndim!=2 or stem_embedding.shape!=(len(stem_starts),self.embedding_dim)
                                    or not np.isfinite(stem_embedding).all() or not len(stem_starts)
                                    or not np.isfinite(stem_starts).all() or np.any(np.diff(stem_starts)<=0)
                                    or (self.is_v8 and not has_v_disk and (stem_local is None or stem_local.ndim!=2 or stem_local.shape!=(len(stem_starts)*self.local_frames,self.embedding_dim)))):
                                    raise ValueError('Vocal embedding cache lỗi: '+str(stem_cache))
                            except Exception:
                                stem_cache.unlink(missing_ok=True)
                                stem_local=None
                        if not stem_cache.exists():
                            if stem_y is None:
                                stem_y,stem_duration=self.load_wave(stem_audio)
                            stem_cqts,stem_starts=self.extract_cqts(stem_y)
                            stem_embedding,stem_local=self.encode_cqt_list(stem_cqts)
                            temporary=stem_cache.with_suffix('.tmp')
                            with temporary.open('wb') as stream:
                                save_kwargs={'embeddings':stem_embedding,'starts':stem_starts}
                                if self.is_v8:save_kwargs['local_embeddings']=stem_local
                                np.savez_compressed(stream,**save_kwargs)
                            temporary.replace(stem_cache)
                        if (stem_embedding.ndim==2 and stem_embedding.shape==(len(stem_starts),self.embedding_dim)
                            and np.isfinite(stem_embedding).all() and len(stem_starts)
                            and np.isfinite(stem_starts).all() and not np.any(np.diff(stem_starts)<=0)):
                            if self.is_v8 and v8_vocal_idx is not None:
                                v8_vocal_idx.add_song(song_id,stem_embedding,local_embeddings=stem_local,expected_local_frames=len(stem_starts)*self.local_frames)
                                stem_local=None
                            entry['vocal_embeddings']=stem_embedding
                            entry['vocal_sha256']=stem_sha
                            entry['vocal_local_embeddings']=stem_local
                            entry['vocal_starts']=stem_starts
                            if self.search_mode not in {'embedding','v8_sota'}:
                                entry['vocal_melody']=self.melody_cache.get(stem_sha,lambda p=stem_audio,y=stem_y: y if y is not None else self.load_wave(p)[0])
                            entry['vocal_source']=smeta.get('model','external')
            except Exception as err:
                print(f'Skip invalid vocal stem for {path.name}: {err}',flush=True)
        return song_id,entry,was_cached

    def rebuild(self,corpus_source=None,cancel_event=None,indexed_files=None):
        t0=time.perf_counter()
        if corpus_source in {'demo_library','catalog'}:
            self.corpus_source=corpus_source
            self.info['corpus_source']=corpus_source
        manifest=self._load_catalog_manifest() if self.corpus_source=='catalog' else {}
        if self.corpus_source=='catalog':
            catalog_dir=DATA_ROOT/'catalog_library'
            catalog_dir.mkdir(parents=True,exist_ok=True)
            sources=sorted(p for p in catalog_dir.iterdir()
                           if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS)
        else:
            demo_dir=DATA_ROOT/'library'
            demo_dir.mkdir(parents=True,exist_ok=True)
            sources=sorted(p for p in demo_dir.iterdir()
                           if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS)
        updated={}
        v8_idx,v8_vocal_idx=self._make_v8_indices()
        total=len(sources)
        embedded_new=0
        cached_reused=0
        failed=[]
        self.indexing_status={'active':bool(total),'phase':'embedding' if total else 'done','corpus_source':self.corpus_source,'done':0,'total':total,'percent':0 if total else 100,'current':'','embedded_new':0,'cached_reused':0,'failed_count':0,'failed':[],'elapsed_seconds':0.0,'error':None}
        for idx,path in enumerate(sources,1):
            if cancel_event and cancel_event.is_set():
                self.indexing_status={**self.indexing_status,'active':False,'phase':'idle'}
                return None
            self.indexing_status={'active':True,'phase':'embedding','corpus_source':self.corpus_source,'done':idx-1,'total':total,'percent':round(((idx-1)/max(1,total))*95),'current':path.name,'embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2),'error':None}
            try:
                song_id,entry,was_cached=self._index_single_path(path,manifest,v8_idx,v8_vocal_idx)
                if song_id in updated:
                    continue
                updated[song_id]=entry
                if indexed_files is not None:
                    indexed_files.append(path.name)
                if was_cached:cached_reused+=1
                else:embedded_new+=1
            except Exception as err:
                print(f'Skip corrupt/unreadable audio {path.name}: {err}',flush=True)
                failed.append({'file':path.name,'error':str(err)})
                continue
            if cancel_event and idx%10==0:
                self.songs=dict(updated)
        if cancel_event and cancel_event.is_set():
            self.indexing_status={**self.indexing_status,'active':False,'phase':'idle'}
            return None
        self.indexing_status={**self.indexing_status,'phase':'building_index','done':total,'percent':96,'current':'Đang dựng chỉ mục FAISS…','embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2)}
        v8_idx,v8_vocal_idx=self._finalize_v8_indices(v8_idx,v8_vocal_idx,updated)
        self.v8_index=v8_idx
        self.v8_vocal_index=v8_vocal_idx
        self.songs=updated
        self.info['corpus_source']=self.corpus_source
        self.info['v8_index_backend']=v8_idx.backend if v8_idx is not None else None
        self.info['vocal_songs']=sum('vocal_embeddings' in song for song in updated.values())
        self.info['vocal_ranking_enabled']=bool(updated) and self.info['vocal_songs']==len(updated)
        self.save_index()
        self._prewarm_runtime()
        self.indexing_status={'active':False,'phase':'done','corpus_source':self.corpus_source,'done':total,'total':total,'percent':100,'current':'','embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2),'error':None}
        return self.library()

    def upsert_files(self,filenames,corpus_source=None,cancel_event=None,indexed_files=None):
        t0=time.perf_counter()
        target=corpus_source if corpus_source in {'demo_library','catalog'} else self.corpus_source
        if target!=self.corpus_source or not self.songs:
            return self.rebuild(target,cancel_event=cancel_event,indexed_files=indexed_files)
        base_dir=DATA_ROOT/('catalog_library' if target=='catalog' else 'library')
        manifest=self._load_catalog_manifest() if target=='catalog' else {}
        paths=[]
        seen=set()
        for raw_name in (filenames or []):
            name=Path(str(raw_name).replace('\\','/')).name
            if not name or name in seen:continue
            candidate=(base_dir/name)
            if candidate.is_file() and candidate.suffix.lower() in AUDIO_EXTENSIONS:
                seen.add(name);paths.append(candidate)
        if not paths:
            self.indexing_status={'active':False,'phase':'done','corpus_source':target,'done':0,'total':0,'percent':100,'current':'','embedded_new':0,'cached_reused':0,'failed_count':0,'failed':[],'elapsed_seconds':0.0,'error':None}
            return self.library()
        total=len(paths)
        embedded_new=0
        cached_reused=0
        failed=[]
        updated=dict(self.songs)
        affected_sids=set()
        v8_idx,v8_vocal_idx=self._make_v8_indices()
        self.indexing_status={'active':True,'phase':'embedding','corpus_source':target,'done':0,'total':total,'percent':0,'current':paths[0].name,'embedded_new':0,'cached_reused':0,'failed_count':0,'failed':[],'elapsed_seconds':0.0,'error':None}
        for idx,path in enumerate(paths,1):
            if cancel_event and cancel_event.is_set():
                self.indexing_status={**self.indexing_status,'active':False,'phase':'idle'}
                return None
            self.indexing_status={'active':True,'phase':'embedding','corpus_source':target,'done':idx-1,'total':total,'percent':round(((idx-1)/max(1,total))*90),'current':path.name,'embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2),'error':None}
            try:
                song_id,entry,was_cached=self._index_single_path(path,manifest,v8_idx,v8_vocal_idx)
                updated[song_id]=entry
                if indexed_files is not None:
                    indexed_files.append(path.name)
                affected_sids.add(song_id)
                if was_cached:cached_reused+=1
                else:embedded_new+=1
            except Exception as err:
                print(f'Upsert audio error {path.name}: {err}',flush=True)
                failed.append({'file':path.name,'error':str(err)})
                continue
        if cancel_event and cancel_event.is_set():
            self.indexing_status={**self.indexing_status,'active':False,'phase':'idle'}
            return None
        self.indexing_status={**self.indexing_status,'phase':'building_index','done':total,'percent':95,'current':'Đang cập nhật chỉ mục FAISS…','embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2)}
        if self.is_v8:
            v8_idx,v8_vocal_idx=self._rebuild_v8_from_songs(
                updated,
                prev_v8_idx=self.v8_index,
                prev_v8_vocal_idx=self.v8_vocal_index,
                warm_only_sids=affected_sids,
                exclude_sids=affected_sids,
            )
            self.v8_index=v8_idx
            self.v8_vocal_index=v8_vocal_idx
        self.songs=updated
        self.info['v8_index_backend']=self.v8_index.backend if self.v8_index is not None else None
        self.info['vocal_songs']=sum('vocal_embeddings' in song for song in updated.values())
        self.info['vocal_ranking_enabled']=bool(updated) and self.info['vocal_songs']==len(updated)
        self.save_index()
        self.indexing_status={'active':False,'phase':'done','corpus_source':target,'done':total,'total':total,'percent':100,'current':'','embedded_new':embedded_new,'cached_reused':cached_reused,'failed_count':len(failed),'failed':failed[-10:],'elapsed_seconds':round(time.perf_counter()-t0,2),'error':None}
        return self.library()

    def start_background_upsert(self,filenames,corpus_source=None):
        with self._rebuild_lock:
            target=corpus_source if corpus_source in {'demo_library','catalog'} else self.corpus_source
            self._rebuild_cancel.set()
            if self._bg_thread and self._bg_thread.is_alive():
                self._bg_thread.join(timeout=1.5)
            self._rebuild_cancel=threading.Event()
            cancel=self._rebuild_cancel
            total=len(filenames or [])
            self.indexing_status={'active':True,'phase':'preparing','corpus_source':target,'done':0,'total':total,'percent':0,'current':'Đang chuẩn bị embedding…','embedded_new':0,'cached_reused':0,'failed_count':0,'failed':[],'elapsed_seconds':0.0,'error':None}
            def worker():
                try:
                    self.upsert_files(filenames,corpus_source=target,cancel_event=cancel)
                except Exception as err:
                    self.indexing_status={'active':False,'phase':'error','corpus_source':target,'done':0,'total':total,'percent':0,'current':'','embedded_new':0,'cached_reused':0,'failed_count':1,'failed':[{'file':'','error':str(err)}],'elapsed_seconds':0.0,'error':str(err)}
                    print(f'Background upsert error: {err}',flush=True)
            self._bg_thread=threading.Thread(target=worker,daemon=True)
            self._bg_thread.start()
            return self.indexing_status

    def remove_songs(self,catalog_track_ids=None,song_ids=None,filenames=None,corpus_source=None):
        t0=time.perf_counter()
        target=corpus_source if corpus_source in {'demo_library','catalog'} else self.corpus_source
        tid_set={str(x).strip() for x in (catalog_track_ids or []) if str(x).strip()}
        sid_set={str(x).strip() for x in (song_ids or []) if str(x).strip()}
        name_set={Path(str(x).replace('\\','/')).name.lower() for x in (filenames or []) if str(x).strip()}
        stem_set={Path(n).stem.lower() for n in name_set}
        removed=[]
        kept={}
        for sid,song in self.songs.items():
            song_path=song.get('path')
            song_fname=song_path.name.lower() if song_path is not None else ''
            song_stem=song_path.stem.lower() if song_path is not None else ''
            song_tid=str(song.get('catalog_track_id') or '').strip()
            match=(
                sid in sid_set
                or (song_tid and song_tid in tid_set)
                or (song_fname and song_fname in name_set)
                or (song_stem and song_stem in stem_set)
            )
            if match:
                removed.append({'song_id':sid,'title':song.get('title',''),'catalog_track_id':song_tid or None})
            else:
                kept[sid]=song
        if removed:
            if self.is_v8:
                v8_idx,v8_vocal_idx=self._rebuild_v8_from_songs(
                    kept,
                    prev_v8_idx=self.v8_index,
                    prev_v8_vocal_idx=self.v8_vocal_index,
                    warm_only_sids=set(),
                )
                self.v8_index=v8_idx
                self.v8_vocal_index=v8_vocal_idx
            self.songs=kept
            self.info['v8_index_backend']=self.v8_index.backend if self.v8_index is not None else None
            self.info['vocal_songs']=sum('vocal_embeddings' in song for song in kept.values())
            self.info['vocal_ranking_enabled']=bool(kept) and self.info['vocal_songs']==len(kept)
            self.save_index()
        return {'removed_count':len(removed),'removed':removed,'remaining':len(self.songs),'corpus_source':target,'elapsed_seconds':round(time.perf_counter()-t0,2)}

    def _prewarm_runtime(self):
        try:
            dummy_y=(0.1*np.sin(np.linspace(0,2*np.pi*220*3,16000*3,dtype=np.float32))).astype(np.float32)
            process_query(dummy_y)
            cqt_list,_=self.extract_cqts(dummy_y)
            if cqt_list:
                self.encode_cqt_list(cqt_list[:1])
            if self.device.type=='cuda' and self.is_v8 and self.v8_index is not None:
                qg=torch.zeros((1,self.embedding_dim),device=self.device,dtype=torch.float16)
                ql=torch.zeros((self.local_frames,self.embedding_dim),device=self.device,dtype=torch.float16)
                score_v8_pair_torch(qg,ql,qg,ql,[0.0],10.0,lengths=self.shingle_lengths,local_frames=self.local_frames,slope_tables=self.v8_index.slope_tables)
                torch.cuda.synchronize()
        except Exception:
            pass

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
            self.indexing_status={'active':True,'phase':'preparing','corpus_source':target,'done':0,'total':0,'percent':0,'error':None}
            same_corpus=(target==self.corpus_source)
            self.corpus_source=target
            self.info['corpus_source']=target
            # Only clear live songs immediately when switching between different corpora
            if not same_corpus:
                self.songs={}
                self.v8_index=None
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
        return [{k:v for k,v in song.items() if k not in {'path','embeddings','local_embeddings','starts','melody',
                  'vocal_embeddings','vocal_local_embeddings','vocal_starts','vocal_melody'}} |
                {'chunks':len(song['starts'])} for song in self.songs.values()]

    def save_index(self):
        flush_file_hash_cache()
        self.info['index_revision']=digest_json(sorted(
            (sid, song.get('catalog_track_id') or '', song['path'].name, song.get('vocal_sha256') or '')
            for sid,song in self.songs.items()
        ))
        value={'model':self.info,'corpus_source':self.corpus_source,'songs':self.library()}
        raw=json.dumps(value,ensure_ascii=False,indent=2)
        cache_root=DATA_ROOT/'.cache'
        cache_root.mkdir(parents=True,exist_ok=True)
        (cache_root/'library_index.json').write_text(raw,encoding='utf-8')
        (cache_root/f'library_index_{self.corpus_source}.json').write_text(raw,encoding='utf-8')

    def _get_cross_model_reranker(self):
        if self.neural_stage5 is not None:
            return self.neural_stage5
        if self._cross_reranker is not None:
            return self._cross_reranker
        v62_ckpt=(DATA_ROOT/'checkpoints/qbh_final_v6_2_best.pth').resolve()
        cnn_zip=(DATA_ROOT/'checkpoints/cnn_stage5.zip').resolve()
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
        from src.models.neural_reranker import NeuralReranker
        self._cross_reranker=NeuralReranker(host,cnn_zip,residual=True,two_channel=True)
        return self._cross_reranker

    def _reference_f0(self, song):
        mix_sha = song['sha256']
        vocal_sha = song.get('vocal_sha256')
        stem = self.stem_root / mix_sha / 'vocals.wav'
        if vocal_sha and stem.is_file():
            return self.f0_cache.get(vocal_sha, lambda: self.load_wave(stem)[0], device=self.device)
        return self.f0_cache.get(mix_sha, lambda: self.load_wave(song['path'])[0], device=self.device)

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
        requested_cascade_k=cascade_k
        cascade_k=CASCADE_CANDIDATES if (cascade_k is None and not (self.is_v8 and mode=='v8_sota')) else cascade_k
        if cascade_k is not None and (type(cascade_k) is not int or cascade_k<1):
            raise ValueError('Top K trước DTW phải là số nguyên dương')
        neural=mode in NEURAL_MODES
        two_model_cnn=mode=='two_model_cnn'
        diverse=mode in DIVERSE_MODES
        use_v8=self.is_v8 and not neural and not two_model_cnn and mode!='melody'
        started=time.perf_counter()
        v8_queries=None
        if neural:
            reranker=getattr(self,'neural_residual' if diverse else 'neural_v7_stage4' if mode=='neural_v7_stage4_rrf' else mode,None)
            if reranker is None:
                raise ValueError('Hãy chọn encoder tương thích với chế độ CNN này')
            neural_query=reranker.encode(y,3.)
            query,qstarts=neural_query[2].numpy(),neural_query[3].tolist()
        elif use_v8:
            eff_shifts=self.test_pitch_shifts
            if duration<8.5 and tuple(self.test_pitch_shifts)==(-1,0,1):
                eff_shifts=(-2,-1,0,1,2)
            v8_queries,qstarts=self.extract_v8(y,eff_shifts)
            query=v8_queries[0][0] if 0 in v8_queries else next(iter(v8_queries.values()))[0]
        else:
            query,qstarts=self.extract(y)
        cross_reranker=None
        cross_query=None
        if two_model_cnn:
            cross_reranker=self._get_cross_model_reranker()
            cross_query=cross_reranker.encode(y,3.)
        query_melody=None
        if mode not in {'embedding','v8_sota'} and not neural and not two_model_cnn:
            query_hash=hashlib.sha256(np.asarray(y,dtype=np.float32).tobytes()).hexdigest()
            query_melody=self.melody_cache.get(query_hash,lambda:y,query=True)
        encoded=time.perf_counter();results=[]
        embedding_scores={};melody_scores={};vocal_scores={}
        has_v8_vocal=False
        if use_v8:
            v8_index=self.v8_index
            if v8_index is None or v8_index.song_count==0:
                memmap_dir=DATA_ROOT/'.cache'/'v8_memmap'/self.corpus_source/self.checkpoint_hash[:12]
                v8_index=ScalableTwoStageIndex(
                    memmap_dir,dimension=self.embedding_dim,shingle_lengths=self.shingle_lengths,
                    hnsw_threshold=V8_HNSW_SONG_THRESHOLD,
                )
                for song in songs_snapshot:
                    v8_index.add_song(
                        song['song_id'],song['embeddings'],
                        local_embeddings=song.get('local_embeddings'),
                        expected_local_frames=len(song['starts'])*self.local_frames,
                    )
                v8_index.build()
            v8_vocal_index=self.v8_vocal_index
            has_v8_vocal=bool(v8_vocal_index is not None and v8_vocal_index.song_count>0)
            v8_shortlist_k=resolve_v8_shortlist_k(
                requested_cascade_k if mode=='v8_sota' else cascade_k,
                len(songs_snapshot),
                is_cuda=(self.device.type == 'cuda'),
                has_vocal=has_v8_vocal,
            )
            csls_alpha=0.30 if len(songs_snapshot)<=1000 else 0.0
            blend_min=0.35
            coarse_mix=v8_index.stage1_candidates_multi_shift(v8_queries,top_k_songs=None,hub_alpha=csls_alpha)
            vocal_rows_by_id={}
            if has_v8_vocal:
                coarse_vocal=v8_vocal_index.stage1_candidates_multi_shift(v8_queries,top_k_songs=None,hub_alpha=csls_alpha)
                vocal_rows_by_id={r[0]:r for r in coarse_vocal}
            mix_rows_by_id={r[0]:r for r in coarse_mix}
            coarse_rows=[]
            for sid_c in set(mix_rows_by_id)|set(vocal_rows_by_id):
                mr=mix_rows_by_id.get(sid_c)
                vr=vocal_rows_by_id.get(sid_c)
                win=mr if (vr is None or (mr is not None and mr[1]>=vr[1])) else vr
                coarse_rows.append((sid_c,win[1],win[2],win[3],win[4],mr,vr))
            coarse_rows.sort(key=lambda row:(-row[1],row[0]))
            if mode == 'v8_sota':
                coarse_rank = {row[0]: rank for rank, row in enumerate(coarse_rows, 1)}

            all_shifts=list(v8_queries.keys())
            use_cuda_stage2=self.device.type=='cuda'
            shortlist_rows=[row for row in coarse_rows[:v8_shortlist_k] if row[0] in songs_by_id]

            # Duration-adaptive Stage 2 shaping:
            # - Short (< 9.5s): strip trailing zero-pad silence frames and switch to (4, 8) shingles if < 28 valid frames.
            # - Long (> 18s / > 4 chunks): focus Stage 2 on the best contiguous 4-chunk window from Stage 1 votes.
            eff_shingle_lengths=self.shingle_lengths
            eff_slope_tables=v8_index.slope_tables
            q_chunk_offset=0
            num_base_chunks=len(query)
            if duration<9.5 and num_base_chunks==1:
                valid_q_frames=max(10,min(self.local_frames,int(round((duration/10.0)*self.local_frames))))
                v8_stage2_queries={sh:(qg,ql[:valid_q_frames]) for sh,(qg,ql) in v8_queries.items()}
                if valid_q_frames<28:
                    eff_shingle_lengths=(4,8)
                    eff_slope_tables=build_diag_slope_tables(eff_shingle_lengths)
            elif num_base_chunks>4:
                max_win=4
                votes=np.zeros(num_base_chunks,dtype=np.float32)
                for rank_w,row_v in enumerate(coarse_rows[:min(25,len(coarse_rows))]):
                    qi_v=int(row_v[2])
                    if 0<=qi_v<num_base_chunks:
                        votes[qi_v]+=max(0.1,float(row_v[1]))/(1.0+0.15*rank_w)
                best_lo=max(0,min(num_base_chunks-max_win,int(np.argmax([votes[i:i+max_win].sum() for i in range(num_base_chunks-max_win+1)]))))
                q_chunk_offset=best_lo
                f0=best_lo*self.local_frames
                f1=(best_lo+max_win)*self.local_frames
                v8_stage2_queries={sh:(qg[best_lo:best_lo+max_win],ql[f0:f1]) for sh,(qg,ql) in v8_queries.items()}
            else:
                v8_stage2_queries=v8_queries

            active_branches=[('mix',v8_index,'embeddings','local_embeddings','starts',5)]
            if has_v8_vocal and v8_vocal_index is not None:
                active_branches.append(('vocal',v8_vocal_index,'vocal_embeddings','vocal_local_embeddings','vocal_starts',6))
            branch_results={name:{} for name,_,_,_,_,_ in active_branches}

            if use_cuda_stage2:
                v8_queries_gpu={
                    sh:(
                        torch.from_numpy(np.asarray(qg,dtype=np.float16)).to(self.device),
                        torch.from_numpy(np.asarray(ql,dtype=np.float16)).to(self.device),
                    )
                    for sh,(qg,ql) in v8_stage2_queries.items()
                }
                for bname,idx_obj,emb_key,loc_key,starts_key,row_idx in active_branches:
                    branch_sids=[]
                    by_sh={sh:[] for sh in all_shifts}
                    for idx_r,row_t in enumerate(shortlist_rows):
                        sid_c=row_t[0]
                        song=songs_by_id[sid_c]
                        if emb_key not in song:
                            continue
                        branch_sids.append(sid_c)
                        br=row_t[row_idx]
                        b_sh=br[4] if br is not None else all_shifts[0]
                        shs=all_shifts if idx_r<V8_STAGE2_MULTISHIFT_TOP else [b_sh if b_sh in v8_queries_gpu else all_shifts[0]]
                        for sh in shs:
                            by_sh[sh].append(sid_c)
                    pairs_by_sid=idx_obj.load_cuda_batch(branch_sids,self.device,songs_by_id,emb_key=emb_key,loc_key=loc_key)
                    b_map=branch_results[bname]
                    for sh,sids in by_sh.items():
                        if not sids:
                            continue
                        qg_t,ql_t=v8_queries_gpu[sh]
                        batch_cands=[]
                        valid_sids=[]
                        for sid_c in sids:
                            pair=pairs_by_sid.get(sid_c)
                            if pair is None:
                                continue
                            song=songs_by_id[sid_c]
                            batch_cands.append((pair[0],pair[1],song[starts_key],song['duration']))
                            valid_sids.append(sid_c)
                        if not batch_cands:
                            continue
                        scs=score_v8_batch_torch(
                            qg_t,ql_t,batch_cands,
                            lengths=eff_shingle_lengths,local_frames=self.local_frames,
                            slope_tables=eff_slope_tables,
                        )
                        hub=csls_alpha if csls_alpha else 0.0
                        for sid_c,sc in zip(valid_sids,scs):
                            adj=float(sc[0])-(hub*idx_obj.hub_bias(sid_c) if hub else 0.0)
                            prev=b_map.get(sid_c)
                            if prev is None or adj>prev[0]:
                                b_map[sid_c]=(adj,sc)
            else:
                def _score_branch_cpu(idx_obj,sid_c,g_emb,loc_fallback,starts_arr,duration_val,branch_row,idx_row):
                    if idx_obj is None or g_emb is None:
                        return None
                    mm=idx_obj.load_local_memmap(sid_c)
                    if mm is not None:
                        ref_arr=mm if (not isinstance(mm,np.memmap) and mm.dtype==np.float32) else np.array(mm,dtype=np.float32,copy=True)
                        del mm
                    else:
                        ref_arr=np.asarray(loc_fallback,dtype=np.float32) if loc_fallback is not None else None
                    if ref_arr is None:
                        return None
                    b_sh=branch_row[4] if branch_row is not None else all_shifts[0]
                    shifts_to_run=all_shifts if idx_row<V8_STAGE2_MULTISHIFT_TOP else [b_sh if b_sh in v8_stage2_queries else all_shifts[0]]
                    best_tuple=None
                    for sh in shifts_to_run:
                        q_g,q_l=v8_stage2_queries[sh]
                        sc=score_v8_pair_fast(
                            q_g,q_l,g_emb,ref_arr,
                            starts_arr,duration_val,
                            lengths=eff_shingle_lengths,local_frames=self.local_frames,
                            slope_tables=eff_slope_tables,
                        )
                        if best_tuple is None or sc[0]>best_tuple[0]:
                            best_tuple=sc
                    if best_tuple is None:
                        return None
                    adj=float(best_tuple[0])-(csls_alpha*idx_obj.hub_bias(sid_c) if csls_alpha else 0.0)
                    return (adj,best_tuple)

                def _score_cpu_row(row_item):
                    idx_r,row_t=row_item
                    sid_c=row_t[0]
                    song=songs_by_id[sid_c]
                    out={}
                    for bname,idx_obj,emb_key,loc_key,starts_key,r_idx in active_branches:
                        if emb_key in song:
                            res=_score_branch_cpu(idx_obj,sid_c,song[emb_key],song.get(loc_key),song[starts_key],song['duration'],row_t[r_idx],idx_r)
                            if res is not None:
                                out[bname]=res
                    return sid_c,out

                shortlist_indexed=list(enumerate(shortlist_rows))
                workers=min(6,max(2,os.cpu_count() or 4),max(1,len(shortlist_indexed)))
                if len(shortlist_indexed)>4:
                    with ThreadPoolExecutor(max_workers=workers) as ex:
                        cpu_scored=list(ex.map(_score_cpu_row,shortlist_indexed))
                else:
                    cpu_scored=[_score_cpu_row(it) for it in shortlist_indexed]
                for sid_c,out in cpu_scored:
                    for bname,res in out.items():
                        branch_results[bname][sid_c]=res

            mix_map=branch_results['mix']
            voc_map=branch_results.get('vocal',{})
            if mix_map and voc_map:
                _m_vals=[v[0] for v in mix_map.values()]
                _v_vals=[v[0] for v in voc_map.values()]
                _m_mu,_m_sd=float(np.mean(_m_vals)),float(np.std(_m_vals))+1e-6
                _v_mu,_v_sd=float(np.mean(_v_vals)),float(np.std(_v_vals))+1e-6
            else:
                _m_mu=_v_mu=0.0;_m_sd=_v_sd=1.0
            scored_shortlist=[]
            for sid_c,best_g,best_qi,best_ri,_,_,_ in shortlist_rows:
                song=songs_by_id[sid_c]
                m_res=mix_map.get(sid_c)
                v_res=voc_map.get(sid_c)
                if m_res is not None and v_res is not None:
                    m_adj,m_tup=m_res; v_adj,v_tup=v_res
                    hi_tup=m_tup if m_adj>=v_adj else v_tup
                    _zm=(m_adj-_m_mu)/_m_sd
                    _zv=(v_adj-_v_mu)/_v_sd
                    _w_min=0.20 if (max(_zm,_zv)>=2.0 and min(_zm,_zv)<=0.0) else blend_min
                    v8_sota=(1.0-_w_min)*max(m_adj,v_adj)+_w_min*min(m_adj,v_adj)
                    _,diag_shingle,fused_diag,q85,g_max,m_start,q_chunk=hi_tup
                    v8_offset_applied=q_chunk_offset
                elif m_res is not None or v_res is not None:
                    adj,tup=m_res if m_res is not None else v_res
                    v8_sota=adj
                    _,diag_shingle,fused_diag,q85,g_max,m_start,q_chunk=tup
                    v8_offset_applied=q_chunk_offset
                elif mode == 'v8_sota':
                    continue  # Neither branch produced a stage-two score.
                else:
                    v8_sota=best_g;diag_shingle=best_g;fused_diag=best_g;q85=best_g;g_max=best_g
                    m_start=float(song['starts'][best_ri]) if best_ri<len(song['starts']) else 0.0
                    q_chunk=best_qi
                    v8_offset_applied=0
                scored_shortlist.append((song,v8_sota,diag_shingle,fused_diag,q85,g_max,m_start,min(len(qstarts)-1,q_chunk+v8_offset_applied)))

            for parsed in scored_shortlist:
                if parsed is None:
                    continue
                song,v8_sota,diag_shingle,fused_diag,q85,g_max,m_start,q_chunk=parsed
                m_end=min(song['duration'],m_start+10.)
                item={'song_id':song['song_id'],'title':song['title'],'filename':song['path'].name,'duration':song['duration'],'catalog_track_id':song.get('catalog_track_id'),
                      'local_score':q85,'diag_shingle_score':diag_shingle,'fused_diag_score':fused_diag,
                      'global_score':g_max,'match_start':m_start,'match_end':m_end,
                      'query_match_start':qstarts[q_chunk],'audio_url':'/audio/'+song['song_id'],
                      'embedding_score':v8_sota,'alignment':None,'vocal_available':'vocal_embeddings' in song}
                embedding_scores[song['song_id']]=v8_sota
                results.append(item)

            coarse_tail = [] if mode == 'v8_sota' else coarse_rows[v8_shortlist_k:]
            for sid_c,best_g,best_qi,best_ri,_,_,_ in coarse_tail:
                song=songs_by_id.get(sid_c)
                if song is None:
                    continue
                m_start=float(song['starts'][best_ri]) if best_ri<len(song['starts']) else 0.0
                m_end=min(song['duration'],m_start+10.)
                item={'song_id':song['song_id'],'title':song['title'],'filename':song['path'].name,'duration':song['duration'],'catalog_track_id':song.get('catalog_track_id'),
                      'local_score':best_g,'diag_shingle_score':best_g,'fused_diag_score':best_g,
                      'global_score':best_g,'match_start':m_start,'match_end':m_end,
                      'query_match_start':qstarts[best_qi],'audio_url':'/audio/'+song['song_id'],
                      'embedding_score':best_g,'alignment':None,'vocal_available':'vocal_embeddings' in song}
                embedding_scores[song['song_id']]=best_g
                results.append(item)
        else:
            for song in songs_snapshot:
                similarities=np.clip(query@song['embeddings'].T,-1.,1.)
                local=local_similarity_score(similarities,self.local_reduction,self.bpwr_pairs)
                if self.is_v6:local=self.local_weight*local+(1.-self.local_weight)*float(similarities.max())
                qi,ri=np.unravel_index(int(similarities.argmax()),similarities.shape)
                start=float(song['starts'][ri]);end=min(song['duration'],start+10.)
                item={'song_id':song['song_id'],'title':song['title'],'filename':song['path'].name,'duration':song['duration'],'catalog_track_id':song.get('catalog_track_id'),'local_score':local,
                                'global_score':float(similarities.max()),'match_start':start,'match_end':end,
                                'query_match_start':qstarts[qi],'audio_url':'/audio/'+song['song_id'],
                                'embedding_score':local,'alignment':None,'vocal_available':'vocal_embeddings' in song}
                embedding_scores[song['song_id']]=local
                results.append(item)
        # Retrieve with the first-stage scorer before any reference DTW/CNN work.
        if (mode in {'cascade','v8_sota'} or neural or two_model_cnn):
            results.sort(key=lambda row:(-row['embedding_score'],row['song_id']))
            if mode!='v8_sota':
                results=results[:cascade_k]
            for rank, item in enumerate(results, 1):
                if use_v8 and mode == 'v8_sota':
                    item['pre_f0_rank'] = rank
                    item['first_stage_rank'] = coarse_rank[item['song_id']]
                else:
                    item['first_stage_rank'] = rank
        f0_reranked=False
        pitch_coverage = float(query_melody['pitch_coverage']) if query_melody is not None else None
        if use_v8 and mode=='v8_sota' and results:
            try:
                q_f0_m,q_f0_v=extract_yin_f0(y,device=self.device)
                pitch_coverage = float(q_f0_v.mean())
                if pitch_coverage>=0.25:
                    s1_top1=float(results[0]['embedding_score'])
                    s1_top2=float(results[1]['embedding_score']) if len(results)>1 else s1_top1
                    f0_weight=0.12*max(0.25,min(1.0,1.0-max(0.0,s1_top1-s1_top2)/0.04))
                    for item in results[:20]:
                        song=songs_by_id[item['song_id']]
                        r_f0_m,r_f0_v=self._reference_f0(song)
                        f0_sc=score_f0_contour_sdtw(q_f0_m,q_f0_v,r_f0_m,r_f0_v,max_q=48,warp_penalty=0.05)
                        item['f0_score']=round(f0_sc,4)
                        item['pre_f0_score']=float(item['embedding_score'])
                        if f0_sc>0.55:
                            item['embedding_score']=float(item['embedding_score'])+f0_weight*(f0_sc-0.55)
                            f0_reranked=True
                    if f0_reranked:
                        results.sort(key=lambda row:(-row['embedding_score'],row['song_id']))
            except Exception as exc:
                logging.warning('F0 Stage 3 rerank skipped: %s',exc)
        melody_candidates_scored=0
        cnn_cache_misses=0
        cnn_reference_seconds=cnn_score_seconds=0.
        for item in results:
            song=songs_by_id[item['song_id']]
            if mode not in {'embedding','v8_sota'} and not neural and not two_model_cnn:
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
                    if not use_v8 or alignment['score']>=0.35:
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
            if mode not in {'cascade','v8_sota'} and not neural and not two_model_cnn and 'vocal_embeddings' in song:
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
            elif mode in {'embedding','v8_sota'} or rerank_fallback:
                score=item['embedding_score']
            elif mode=='cascade':
                if use_v8 and 'melody_score' in item:
                    score=0.65*item['embedding_score']+0.35*item['melody_score']
                else:
                    score=item.get('melody_score',-1.)
            elif mode=='melody':
                score=item.get('melody_score',-1.)
            else:
                score=fusion[sid]
            item['rank_score']=score
            if use_v8 and mode in {'embedding','v8_sota','cascade'}:
                item['confidence_score']=float(np.clip((score-0.12)/0.63,0.0,0.99))
            else:
                item['confidence_score']=float(np.clip(score,0.0,0.99))
            # For clients predating branch scores, preserve local_score as backbone cosine.
            clip_seconds=min(30.,max(1.,item['match_end']-item['match_start']))
            item['excerpt_url']=f'/clip/{sid}?start={item["match_start"]:.3f}&duration={clip_seconds:.3f}'
        results.sort(key=lambda row:(-row['rank_score'],row['song_id']))
        return {'results':results if top_k is None else results[:top_k],'library_size':len(songs_snapshot),'corpus_source':self.corpus_source,'query_seconds':round(duration,3),
                **({'coarse_top20': [
                    {'song_id': row[0], 'title': songs_by_id[row[0]]['title'],
                     'first_stage_rank': coarse_rank[row[0]], 'embedding_score': float(row[1])}
                    for row in coarse_rows[:20] if row[0] in songs_by_id
                ]} if use_v8 and mode == 'v8_sota' else {}),
                'search_mode':mode,'active_branches':list(branches) if mode=='hybrid' else
                    ['v8_diag_shingle']+(['melody'] if melody_scores else []) if (mode=='cascade' and use_v8) else
                    ['embedding']+(['melody'] if melody_scores else []) if mode=='cascade' else
                    ['v8_diag_shingle','v8_tta']+(['vocal'] if has_v8_vocal else [])+(['f0_sdtw'] if f0_reranked else []) if (mode in {'embedding','v8_sota'} and use_v8) else
                    ['embedding','cnn_stage5'] if two_model_cnn else ['embedding',mode] if neural else [mode],
                'candidates_scored':len(results),
                'embedding_candidates_scored':len(embedding_scores),
                'melody_candidates_scored':melody_candidates_scored,
                'neural_candidates_scored':len(results) if (neural or two_model_cnn) else 0,
                'cnn_cache_misses':cnn_cache_misses,
                'cnn_reference_seconds':round(cnn_reference_seconds,3),
                'cnn_score_seconds':round(cnn_score_seconds,3),
                'shortlist_size':len(results) if (mode in {'cascade','v8_sota'} or neural or two_model_cnn) else None,
                'cascade_k':cascade_k if (mode=='cascade' or neural or two_model_cnn) else None,
                'rerank_fallback':rerank_fallback,
                'local_reduction':self.local_reduction,
                'embedding_scorer':self.embedding_scorer or self.local_reduction,
                'model_label':self.info.get('label','Model v3'),
                'query_chunks':len(query),'query_kind':query_kind,
                'query_pitch_coverage':pitch_coverage,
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
        if 'coarse_top20' not in result:
            coarse = sorted(
                (item for item in result['full_ranking'] if item.get('first_stage_rank',21)<=20),
                key=lambda item:item['first_stage_rank'])
            result['coarse_top20']=[
                {'song_id':item['song_id'],'title':item['title'],'first_stage_rank':item['first_stage_rank'],
                 'embedding_score':item['embedding_score']} for item in coarse]
        del result['full_ranking']
        result['query_processing']=processing
        result['ranking_diagnostics']={
            'top1_top2_margin':(result['results'][0]['rank_score']-result['results'][1]['rank_score'])
                               if len(result['results'])>1 else None,
            'vocal_songs':self.info['vocal_songs'],
            'vocal_ranking_enabled':'vocal' in result['active_branches'],
            'pitch_coverage':result['query_pitch_coverage'],
            'calibrated':False,
        }
        # Snapshot the server's own ranking, model and gallery (top20 only, no 997-item deep copy overhead).
        search_id=self.feedback.remember(y,processed,json.loads(json.dumps(result)),
                                       self.library(),json.loads(json.dumps(self.info)))
        result['search_id']=search_id
        result['processed_audio_url']='/query-preview/'+search_id
        result['feedback_songs']=[{'song_id':s['song_id'],'title':s['title']} for s in self.library()]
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
        song_path=self.songs[song_id]['path']
        ffmpeg=_find_ffmpeg()
        if ffmpeg:
            cmd=[ffmpeg,'-hide_banner','-loglevel','error','-ss',f'{start:.3f}','-t',f'{duration:.3f}',
                 '-i',str(song_path),'-f','wav','-ac','1','-ar','16000','-acodec','pcm_s16le','pipe:1']
            proc=subprocess.run(cmd,capture_output=True,timeout=15)
            if proc.returncode==0 and len(proc.stdout)>44:
                return proc.stdout
        y,_=self.load_wave(song_path)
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
        lib_dir=DATA_ROOT/'library'
        lib_dir.mkdir(parents=True,exist_ok=True)
        target=lib_dir/f'{stem}-{sha[:8]}{suffix}'
        target.write_bytes(data)
        try:return self.rebuild()
        except Exception:
            target.unlink(missing_ok=True)
            raise
