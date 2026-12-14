"""Cached harmonic/pitch features and ordered, transposition-aware subsequence DTW.

This DSP branch needs no QBH retraining. It is not RMVPE or a vocal separator.
"""
import bootstrap
from dataclasses import asdict, dataclass
import hashlib
import json
from pathlib import Path

import librosa
import numpy as np
from numba import njit
from scipy.ndimage import gaussian_filter1d, median_filter


@dataclass(frozen=True)
class MelodyConfig:
    version: str = 'harmonic_cqt_pyin_sdtw_v1'
    sample_rate: int = 16000
    analysis_hop: int = 320
    pooling: int = 5  # 100 ms matching frames; independent of CoverHunter chunk size.
    n_bins: int = 180
    bins_per_octave: int = 36
    fmin: float = 65.40639132514966
    warp_penalty: float = 0.03
    max_query_frames: int = 300
    min_active_seconds: float = 2.0
    query_pitch_weight: float = 0.5


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def validate_features(value):
    chroma, times, active = value['chroma'], value['times'], value['active']
    if chroma.ndim != 2 or chroma.shape[1] != 12 or len(chroma) < 2:
        raise ValueError('Melody features need at least two [T,12] frames')
    if times.shape != (len(chroma),) or active.shape != times.shape:
        raise ValueError('Melody timestamps/mask do not match features')
    if active.dtype!=np.bool_:raise ValueError('Melody active mask must be boolean')
    if not np.isfinite(chroma).all() or not np.isfinite(times).all() or np.any(np.diff(times) <= 0):
        raise ValueError('Non-finite/non-monotonic melody features')
    return value


class MelodyExtractor:
    def __init__(self, config=None):
        self.config = config or MelodyConfig()
        self.contract = {**asdict(self.config), 'librosa': librosa.__version__}

    def extract(self, y, query=False):
        cfg = self.config
        y = np.asarray(y, dtype=np.float32)
        if y.ndim != 1 or len(y) < cfg.sample_rate // 2 or not np.isfinite(y).all():
            raise ValueError('Invalid waveform for melody extraction')
        cqt = np.abs(librosa.cqt(y, sr=cfg.sample_rate, hop_length=cfg.analysis_hop,
            fmin=cfg.fmin, n_bins=cfg.n_bins, bins_per_octave=cfg.bins_per_octave))
        # Harmonic masking suppresses transients; it does NOT isolate vocals.
        harmonic, _ = librosa.decompose.hpss(cqt, kernel_size=(15, 15), margin=(2., 2.))
        harmonic = np.maximum(harmonic - .25 * median_filter(harmonic, size=(1, 151)), 0.)
        salience = np.sqrt(harmonic + 1e-10)
        chroma = salience.reshape(5, 12, 3, -1).sum(axis=(0, 2)).T
        chroma = np.maximum(chroma - .5 * np.median(chroma, axis=1, keepdims=True), 0.)
        rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=cfg.analysis_hop)[0]
        count = min(len(chroma), len(rms)); chroma = chroma[:count]; rms = rms[:count]
        active = rms > max(1e-5, float(rms.max()) * .025)
        pitch_coverage = 0.
        if query:
            # Monophonic query only: never pretend pYIN is a polyphonic vocal estimator.
            f0, voiced, probability = librosa.pyin(y, sr=cfg.sample_rate, fmin=cfg.fmin,
                fmax=1046.502, frame_length=2048, hop_length=cfg.analysis_hop,
                resolution=.2, n_thresholds=30)
            n = min(count, len(f0)); f0=f0[:n]; voiced=voiced[:n]; probability=probability[:n]
            good = voiced & np.isfinite(f0) & (probability >= .1) & active[:n]
            pitch_coverage = float(good.mean())
            pitch = np.zeros((count, 12), dtype=np.float32)
            if good.any():
                midi = librosa.hz_to_midi(f0[good])
                pcs = np.arange(12)[None, :]
                distance = np.abs((pcs - midi[:, None] + 6) % 12 - 6)
                pitch[np.flatnonzero(good)] = np.exp(-.5 * (distance / .65) ** 2)
                chroma = normalize(chroma)
                weight = np.zeros(count); weight[:n][good] = cfg.query_pitch_weight
                chroma = chroma * (1 - weight[:, None]) + normalize(pitch) * weight[:, None]
        # Pool adjacent analysis frames, retaining real timestamps (no removal of internal pauses).
        blocks = (count + cfg.pooling - 1) // cfg.pooling
        pooled = np.zeros((blocks, 12), dtype=np.float32)
        flags = np.zeros(blocks, dtype=bool)
        for i in range(blocks):
            start, end = i*cfg.pooling, min(count, (i+1)*cfg.pooling)
            pooled[i] = chroma[start:end].mean(0); flags[i] = active[start:end].mean() >= .4
        times = (np.arange(blocks, dtype=np.float32)*cfg.pooling + (cfg.pooling-1)/2)*cfg.analysis_hop/cfg.sample_rate
        pooled = normalize(gaussian_filter1d(pooled, .6, axis=0))
        if query and flags.any():
            # Remove only edge silence; timestamp offsets remain explicit.
            start=max(0, np.flatnonzero(flags)[0]-1); end=min(blocks,np.flatnonzero(flags)[-1]+2)
            pooled, flags, times = pooled[start:end], flags[start:end], times[start:end]
        result = {'chroma': pooled, 'times': times, 'active': flags,
                  'pitch_coverage': np.array(pitch_coverage, dtype=np.float32)}
        return validate_features(result)


def normalize(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-8)


class MelodyCache:
    def __init__(self, directory, extractor=None):
        self.directory = Path(directory); self.directory.mkdir(parents=True, exist_ok=True)
        self.extractor = extractor or MelodyExtractor()

    def get(self, audio_hash, load_audio, query=False):
        key = fingerprint({'audio': audio_hash, 'feature': self.extractor.contract, 'query': query})
        path = self.directory/(key+'.npz')
        if path.exists():
            with np.load(path, allow_pickle=False) as data:
                return validate_features({k: data[k] for k in data.files})
        value = self.extractor.extract(load_audio(), query=query)
        temporary = path.with_suffix('.tmp')
        with temporary.open('wb') as stream: np.savez_compressed(stream, **value)
        temporary.replace(path)
        return value


@njit(cache=True)
def _subsequence_path(cost, penalty):
    """Steps (1,1),(1,2),(2,1): monotonic order and local tempo in [1/2,2].

    Every query frame contributes once, including the intermediate frame of (2,1).
    Returns total cost / query frames plus one contiguous reference interval.
    """
    n, m = cost.shape
    # Only two previous rows are required. Keep starts as well to recover the interval.
    distance = np.full((3, m), np.inf, dtype=np.float32)
    starts = np.zeros((3, m), dtype=np.int32)
    for j in range(m): distance[0,j]=cost[0,j]; starts[0,j]=j
    for i in range(1,n):
        current=i%3;previous=(i-1)%3;previous_two=(i-2)%3
        distance[current,:]=np.inf
        for j in range(1,m):
            best=distance[previous,j-1]+cost[i,j]; start=starts[previous,j-1]
            if j>=2:
                candidate=distance[previous,j-2]+.5*(cost[i,j-1]+cost[i,j])+penalty
                if candidate<best: best=candidate;start=starts[previous,j-2]
            if i>=2:
                candidate=distance[previous_two,j-1]+cost[i-1,j]+cost[i,j]+2*penalty
                if candidate<best: best=candidate;start=starts[previous_two,j-1]
            distance[current,j]=best;starts[current,j]=start
    last=(n-1)%3
    end=int(np.argmin(distance[last])); start=int(starts[last,end])
    return float(distance[last,end]/n),start,end


def align_melody(query, reference, config=None):
    cfg=config or MelodyConfig()
    validate_features(query);validate_features(reference)
    stride=max(1,int(np.ceil(len(query['chroma'])/cfg.max_query_frames)))
    q=query['chroma'][::stride];r=reference['chroma'][::stride]
    qa=query['active'][::stride];ra=reference['active'][::stride]
    active_seconds=float(query['active'].sum()*cfg.analysis_hop*cfg.pooling/cfg.sample_rate)
    if float(query['pitch_coverage'])<.1:
        return {'available':False,'reason':'insufficient_voiced_pitch_evidence'}
    if active_seconds<cfg.min_active_seconds or len(q)<3 or len(r)<max(2,len(q)//2):
        return {'available':False,'reason':'insufficient_active_audio'}
    best=None
    for shift in range(-6,6):
        similarity=np.clip(np.roll(q,shift,axis=1)@r.T,0.,1.)
        cost=(1-similarity).astype(np.float32)
        cost[~qa,:]=.5;cost[:,~ra]=1.
        distance,start,end=_subsequence_path(cost,cfg.warp_penalty)
        if best is None or distance<best['distance']:
            times=reference['times'][::stride]
            hop=cfg.analysis_hop*cfg.pooling/cfg.sample_rate*stride
            best={'available':True,'distance':distance,'score':float(np.clip(1-distance,0,1)),
                  'start':max(0.,float(times[start])-hop/2),'end':float(times[end])+hop/2,
                  'shift_semitones':shift,'tempo_ratio':float((end-start+1)/len(q)),
                  'active_seconds':active_seconds,'query_pitch_coverage':float(query['pitch_coverage'])}
    return best


def reciprocal_rank_fusion(branches, weights=None, k=10.):
    """Fuse complete per-song score dictionaries; missing branches contribute nothing."""
    weights=weights or {};output={}
    for name,scores in branches.items():
        for rank,(song,_) in enumerate(sorted(scores.items(),key=lambda x:(-x[1],x[0])),1):
            output[song]=output.get(song,0.)+weights.get(name,1.)/(k+rank)
    return output
