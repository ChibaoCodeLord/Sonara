"""Scalable V8 Two-Stage Index for Sonara QBH Engine.

Stage 1 (Coarse Global Recall):
  - Automatically selects FAISS `IndexFlatIP` for small libraries (< 1,000 songs)
    and FAISS `IndexHNSWFlat` (M=32, efConstruction=128, efSearch=96) for >= 1,000 songs,
    with a vectorized NumPy exact fallback if `faiss` is not installed.

Stage 2 (Fine Temporal Alignment):
  - Stores each song's local frame embeddings as disk-backed `float16` `.npy` memmap
    files instead of holding all local frame tensors in RAM.
  - Computes Q85 + Multi-Tempo Diagonal Shingle `(8, 16)` without `F.conv2d` im2col
    overhead, returning exact `(v8_sota, diag_shingle, fused_diag, q85, global_max,
    match_start, q_chunk)` tuples.
"""
from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np

try:
    import faiss  # type: ignore
except ImportError:
    faiss = None

try:
    import torch  # type: ignore
except ImportError:
    torch = None


def build_diag_slope_tables(lengths: Sequence[int] = (8, 16)) -> Dict[int, Tuple[int, List[List[int]]]]:
    """Precompute column index offsets for diagonal shingle slopes `(1.0, 0.8, 1.25)`."""
    tables: Dict[int, Tuple[int, List[List[int]]]] = {}
    for raw_len in lengths:
        L = int(raw_len)
        slopes = [1.0, 0.8, 1.25] if L >= 5 else [1.0]
        W = int(round(max(slopes) * (L - 1))) + 1
        cols_list = [[min(W - 1, int(round(sl * i))) for i in range(L)] for sl in slopes]
        tables[L] = (W, cols_list)
    return tables


def fast_diag_shingle_matrix(
    sim: np.ndarray,
    L: int,
    slope_tables: Dict[int, Tuple[int, List[List[int]]]],
    local_frames: int = 41,
) -> Tuple[float, int, int]:
    """Compute diagonal shingle top-80% mean and best `(q_pos, r_pos)` without im2col."""
    W, cols_list = slope_tables[int(L)]
    Tq, Tr = sim.shape
    Tq_out = Tq - L + 1
    Tg_out = Tr - W + 1
    inv_L = 1.0 / float(L)

    best_per_q: Optional[np.ndarray] = None
    best_val = -np.inf
    best_q = 0
    best_r = 0
    q_valid = np.arange(Tq_out) % local_frames + L <= local_frames
    r_offset = np.arange(Tg_out) % local_frames

    for cols in cols_list:
        acc = sim[0:Tq_out, cols[0]:cols[0] + Tg_out].copy()
        for i in range(1, L):
            acc += sim[i:i + Tq_out, cols[i]:cols[i] + Tg_out]
        acc *= inv_L
        acc[:, r_offset + cols[-1] >= local_frames] = -np.inf
        acc[~q_valid, :] = -np.inf

        row_max = acc.max(axis=1)
        best_per_q = row_max if best_per_q is None else np.maximum(best_per_q, row_max)

        flat_idx = int(acc.argmax())
        q_pos, r_pos = divmod(flat_idx, Tg_out)
        cur_max = float(acc[q_pos, r_pos])
        if cur_max > best_val:
            best_val = cur_max
            best_q = int(q_pos)
            best_r = int(r_pos)

    assert best_per_q is not None
    best_per_q = best_per_q[q_valid]
    n_sh = len(best_per_q)
    if n_sh > 2:
        k_sh = max(1, int(round(0.80 * n_sh)))
        score = float(np.partition(best_per_q, -k_sh)[-k_sh:].mean())
    else:
        score = float(best_per_q.mean())
    return score, best_q, best_r


def score_v8_pair_fast(
    q_global: np.ndarray,
    q_local: np.ndarray,
    ref_global: np.ndarray,
    ref_local: np.ndarray,
    ref_starts: Sequence[float],
    ref_duration: float,
    lengths: Sequence[int] = (8, 16),
    local_frames: int = 41,
    slope_tables: Optional[Dict[int, Tuple[int, List[List[int]]]]] = None,
) -> Tuple[float, float, float, float, float, float, int]:
    """Score a query/reference pair with V8 global + Q85 + multi-tempo diagonal shingle."""
    g_sims = q_global.astype(np.float32, copy=False) @ ref_global.astype(np.float32, copy=False).T
    np.clip(g_sims, -1.0, 1.0, out=g_sims)
    qi_g, ri_g = np.unravel_index(int(g_sims.argmax()), g_sims.shape)
    global_max = float(g_sims[qi_g, ri_g])

    ref_f32 = ref_local if ref_local.dtype == np.float32 else np.asarray(ref_local, dtype=np.float32)
    ql_f32 = q_local if q_local.dtype == np.float32 else np.asarray(q_local, dtype=np.float32)
    sim = ql_f32 @ ref_f32.T
    np.clip(sim, -1.0, 1.0, out=sim)
    max_per_q = sim.max(axis=1)
    if len(max_per_q) > 4:
        k = max(1, int(round(0.85 * len(max_per_q))))
        q85 = float(np.partition(max_per_q, -k)[-k:].mean())
    else:
        q85 = float(max_per_q.mean())

    tables = slope_tables or build_diag_slope_tables(lengths)
    Tq, Tr = sim.shape
    diag_vals: List[float] = []
    best_r_frame: Optional[int] = None
    best_q_frame: Optional[int] = None

    for L in sorted(tables.keys()):
        W = tables[L][0]
        if Tq >= L and Tr >= W and L <= local_frames:
            val, q_pos, r_pos = fast_diag_shingle_matrix(sim, L, tables, local_frames)
            diag_vals.append(val)
            best_q_frame = q_pos
            best_r_frame = r_pos

    if not diag_vals:
        diag_shingle = q85
    elif len(diag_vals) == 2:
        diag_shingle = float(0.60 * diag_vals[0] + 0.40 * diag_vals[1])
    else:
        diag_shingle = float(np.mean(diag_vals))

    return _finalize_v8_score(
        diag_shingle, q85, global_max, best_q_frame, best_r_frame,
        qi_g, ri_g, ref_starts, ref_duration, local_frames, len(q_global),
    )


def _finalize_v8_score(
    diag_shingle: float,
    q85: float,
    global_max: float,
    best_q_frame: Optional[int],
    best_r_frame: Optional[int],
    qi_g: int,
    ri_g: int,
    ref_starts: Sequence[float],
    ref_duration: float,
    local_frames: int,
    num_q_chunks: int,
) -> Tuple[float, float, float, float, float, float, int]:
    """Compute final weighted V8 SOTA score and localized timestamp."""
    fused_diag = float(0.50 * q85 + 0.30 * diag_shingle + 0.20 * global_max)
    v8_sota = float(0.70 * diag_shingle + 0.30 * fused_diag)

    if best_r_frame is not None and len(ref_starts) > 0:
        chunk_idx = min(len(ref_starts) - 1, best_r_frame // max(1, local_frames))
        sub_offset = ((best_r_frame % max(1, local_frames)) / max(1, local_frames)) * 10.0
        match_start = min(max(0.0, float(ref_duration) - 1.0), float(ref_starts[chunk_idx]) + sub_offset)
        q_chunk = min(max(0, (best_q_frame or 0) // max(1, local_frames)), max(0, num_q_chunks - 1))
    else:
        match_start = float(ref_starts[ri_g]) if len(ref_starts) else 0.0
        q_chunk = int(qi_g)
    return v8_sota, diag_shingle, fused_diag, q85, global_max, match_start, q_chunk


def score_v8_pair_torch(
    q_global_t: 'torch.Tensor',
    q_local_t: 'torch.Tensor',
    ref_global_t: 'torch.Tensor',
    ref_local_t: 'torch.Tensor',
    ref_starts: Sequence[float],
    ref_duration: float,
    lengths: Sequence[int] = (8, 16),
    local_frames: int = 41,
    slope_tables: Optional[Dict[int, Tuple[int, List[List[int]]]]] = None,
) -> Tuple[float, float, float, float, float, float, int]:
    """GPU/Torch Stage-2 scoring matching `score_v8_pair_fast` with a single device sync."""
    assert torch is not None
    with torch.inference_mode():
        dev = q_local_t.device
        g_sims = torch.matmul(q_global_t, ref_global_t.T).clamp_(-1.0, 1.0)
        g_flat_t = torch.argmax(g_sims)
        n_ref_g = g_sims.shape[1]
        global_max_t = g_sims.reshape(-1)[g_flat_t].float()

        sim = torch.matmul(q_local_t, ref_local_t.T).float().clamp_(-1.0, 1.0)
        max_per_q = sim.amax(dim=1)
        if len(max_per_q) > 4:
            k = max(1, int(round(0.85 * len(max_per_q))))
            q85_t = torch.topk(max_per_q, k=k).values.mean()
        else:
            q85_t = max_per_q.mean()

        tables = slope_tables or build_diag_slope_tables(lengths)
        Tq, Tr = sim.shape
        diag_tensors: List['torch.Tensor'] = []
        best_r_frame_t: Optional['torch.Tensor'] = None
        best_q_frame_t: Optional['torch.Tensor'] = None

        for L in sorted(tables.keys()):
            W, cols_list = tables[L]
            if Tq < L or Tr < W or L > local_frames:
                continue
            Tq_out = Tq - L + 1
            Tg_out = Tr - W + 1
            q_valid = torch.arange(Tq_out, device=dev) % local_frames + L <= local_frames
            r_offset = torch.arange(Tg_out, device=dev) % local_frames
            inv_L = 1.0 / float(L)
            best_per_q = None
            best_val_t = torch.tensor(-float('inf'), device=dev, dtype=torch.float32)
            best_flat_t = torch.tensor(0, device=dev, dtype=torch.long)

            for cols in cols_list:
                acc = sim[0:Tq_out, cols[0]:cols[0] + Tg_out].clone()
                for i in range(1, L):
                    acc.add_(sim[i:i + Tq_out, cols[i]:cols[i] + Tg_out])
                acc.mul_(inv_L)
                acc.masked_fill_(r_offset + cols[-1] >= local_frames, -float('inf'))
                acc.masked_fill_(~q_valid[:, None], -float('inf'))
                row_max = acc.amax(dim=1)
                best_per_q = row_max if best_per_q is None else torch.maximum(best_per_q, row_max)

                flat_t = torch.argmax(acc)
                cur_max_t = acc.reshape(-1)[flat_t]
                better = cur_max_t > best_val_t
                best_val_t = torch.where(better, cur_max_t, best_val_t)
                best_flat_t = torch.where(better, flat_t, best_flat_t)

            assert best_per_q is not None
            best_per_q = best_per_q[q_valid]
            n_sh = len(best_per_q)
            if n_sh > 2:
                k_sh = max(1, int(round(0.80 * n_sh)))
                diag_tensors.append(torch.topk(best_per_q, k=k_sh).values.mean())
            else:
                diag_tensors.append(best_per_q.mean())
            best_q_frame_t = torch.div(best_flat_t, Tg_out, rounding_mode='floor')
            best_r_frame_t = best_flat_t % Tg_out

        if not diag_tensors:
            diag_shingle_t = q85_t
        elif len(diag_tensors) == 2:
            diag_shingle_t = 0.60 * diag_tensors[0] + 0.40 * diag_tensors[1]
        else:
            diag_shingle_t = torch.stack(diag_tensors).mean()

        has_frames = 1.0 if best_r_frame_t is not None else 0.0
        qf_t = best_q_frame_t.float() if best_q_frame_t is not None else torch.tensor(0.0, device=dev)
        rf_t = best_r_frame_t.float() if best_r_frame_t is not None else torch.tensor(0.0, device=dev)
        scalars = torch.stack([diag_shingle_t, q85_t, global_max_t, g_flat_t.float(), qf_t, rf_t]).tolist()

    diag_shingle, q85, global_max, g_flat_f, qf_f, rf_f = scalars
    qi_g, ri_g = divmod(int(g_flat_f), n_ref_g)
    best_q_frame = int(qf_f) if has_frames else None
    best_r_frame = int(rf_f) if has_frames else None
    return _finalize_v8_score(
        float(diag_shingle), float(q85), float(global_max), best_q_frame, best_r_frame,
        qi_g, ri_g, ref_starts, ref_duration, local_frames, int(q_global_t.shape[0]),
    )


def score_v8_batch_torch(
    q_global_t: 'torch.Tensor',
    q_local_t: 'torch.Tensor',
    candidates: Sequence[Tuple['torch.Tensor', 'torch.Tensor', Sequence[float], float]],
    lengths: Sequence[int] = (8, 16),
    local_frames: int = 41,
    slope_tables: Optional[Dict[int, Tuple[int, List[List[int]]]]] = None,
    chunk_batch_size: int = 36,
) -> List[Tuple[float, float, float, float, float, float, int]]:
    """Batched GPU Stage-2 scoring matching `score_v8_pair_torch` with minimal kernel launches."""
    assert torch is not None
    if not candidates:
        return []
    tables = slope_tables or build_diag_slope_tables(lengths)
    sorted_lengths = sorted(tables.keys())
    dev = q_local_t.device
    Nq = int(q_global_t.shape[0])
    Tq = int(q_local_t.shape[0])
    D = int(q_local_t.shape[1])

    # Sort indices by reference length so padding overhead inside each batch stays tiny
    order = sorted(range(len(candidates)), key=lambda idx: int(candidates[idx][1].shape[0]))
    results: List[Optional[Tuple[float, float, float, float, float, float, int]]] = [None] * len(candidates)

    with torch.inference_mode():
        for start in range(0, len(order), max(1, int(chunk_batch_size))):
            sub_idx = order[start:start + max(1, int(chunk_batch_size))]
            B = len(sub_idx)
            nref_list = [int(candidates[i][0].shape[0]) for i in sub_idx]
            tr_list = [int(candidates[i][1].shape[0]) for i in sub_idx]
            max_nref = max(nref_list)
            max_tr = max(tr_list)

            rg_pad = torch.zeros((B, max_nref, D), device=dev, dtype=q_global_t.dtype)
            rl_pad = torch.zeros((B, max_tr, D), device=dev, dtype=q_local_t.dtype)
            for bi, orig_i in enumerate(sub_idx):
                rg, rl, _, _ = candidates[orig_i]
                rg_pad[bi, :nref_list[bi]] = rg
                rl_pad[bi, :tr_list[bi]] = rl

            nref_t = torch.tensor(nref_list, device=dev, dtype=torch.long)
            tr_t = torch.tensor(tr_list, device=dev, dtype=torch.long)

            g_sims = torch.matmul(q_global_t.unsqueeze(0), rg_pad.transpose(1, 2)).float().clamp_(-1.0, 1.0)
            g_mask = torch.arange(max_nref, device=dev)[None, None, :] >= nref_t[:, None, None]
            g_sims = g_sims.masked_fill(g_mask, -1e4)
            g_flat_t = g_sims.view(B, -1).argmax(dim=1)
            global_max_t = g_sims.view(B, -1).gather(1, g_flat_t[:, None]).squeeze(1)

            sim = torch.matmul(q_local_t.unsqueeze(0), rl_pad.transpose(1, 2)).clamp_(-1.0, 1.0)
            l_mask = torch.arange(max_tr, device=dev)[None, None, :] >= tr_t[:, None, None]
            sim = sim.masked_fill(l_mask, -1e4)

            max_per_q = sim.amax(dim=2).float()
            if Tq > 4:
                k_q = max(1, int(round(0.85 * Tq)))
                q85_t = torch.topk(max_per_q, k=k_q, dim=1).values.mean(dim=1)
            else:
                q85_t = max_per_q.mean(dim=1)

            diag_by_L: List['torch.Tensor'] = []
            valid_by_L: List['torch.Tensor'] = []
            best_qf_t = torch.zeros(B, device=dev, dtype=torch.long)
            best_rf_t = torch.zeros(B, device=dev, dtype=torch.long)
            has_any_L = torch.zeros(B, device=dev, dtype=torch.bool)

            for L in sorted_lengths:
                W, cols_list = tables[L]
                if Tq < L or max_tr < W or L > local_frames:
                    continue
                valid_L = tr_t >= W
                Tq_out = Tq - L + 1
                Tg_out = max_tr - W + 1
                q_valid = torch.arange(Tq_out, device=dev) % local_frames + L <= local_frames
                r_offset = torch.arange(Tg_out, device=dev) % local_frames
                inv_L = 1.0 / float(L)
                r_valid_lim = (tr_t - W + 1).clamp(min=0)
                sh_mask = torch.arange(Tg_out, device=dev)[None, None, :] >= r_valid_lim[:, None, None]

                best_per_q = None
                best_val_t = torch.full((B,), -float('inf'), device=dev, dtype=torch.float32)
                best_flat_t = torch.zeros(B, device=dev, dtype=torch.long)

                for cols in cols_list:
                    acc = sim[:, 0:Tq_out, cols[0]:cols[0] + Tg_out].clone()
                    for i in range(1, L):
                        acc.add_(sim[:, i:i + Tq_out, cols[i]:cols[i] + Tg_out])
                    acc.mul_(inv_L)
                    acc = acc.masked_fill(sh_mask | (r_offset + cols[-1] >= local_frames), -1e4)
                    acc.masked_fill_(~q_valid[None, :, None], -1e4)
                    row_max = acc.amax(dim=2).float()
                    best_per_q = row_max if best_per_q is None else torch.maximum(best_per_q, row_max)

                    acc_f = acc.view(B, -1)
                    flat_t = acc_f.argmax(dim=1)
                    cur_max_t = acc_f.gather(1, flat_t[:, None]).squeeze(1).float()
                    better = cur_max_t > best_val_t
                    best_val_t = torch.where(better, cur_max_t, best_val_t)
                    best_flat_t = torch.where(better, flat_t, best_flat_t)

                assert best_per_q is not None
                # Avoid CUDA nonzero synchronization on a boolean index. Each
                # complete query window has exactly local_frames-L+1 valid starts.
                if Tq % local_frames == 0:
                    valid_starts = local_frames - L + 1
                    best_per_q = best_per_q.unfold(1, valid_starts, local_frames).flatten(1)
                else:
                    best_per_q = best_per_q[:, q_valid]
                n_sh = int(best_per_q.shape[1])
                if n_sh > 2:
                    k_sh = max(1, int(round(0.80 * n_sh)))
                    d_val = torch.topk(best_per_q, k=k_sh, dim=1).values.mean(dim=1)
                else:
                    d_val = best_per_q.mean(dim=1)
                diag_by_L.append(torch.where(valid_L, d_val, q85_t))
                valid_by_L.append(valid_L)

                cand_qf = torch.div(best_flat_t, Tg_out, rounding_mode='floor')
                cand_rf = best_flat_t % Tg_out
                best_qf_t = torch.where(valid_L, cand_qf, best_qf_t)
                best_rf_t = torch.where(valid_L, cand_rf, best_rf_t)
                has_any_L = has_any_L | valid_L

            if not diag_by_L:
                diag_shingle_t = q85_t
            elif len(diag_by_L) == 2:
                both = valid_by_L[0] & valid_by_L[1]
                only0 = valid_by_L[0] & (~valid_by_L[1])
                diag_shingle_t = torch.where(
                    both,
                    0.60 * diag_by_L[0] + 0.40 * diag_by_L[1],
                    torch.where(only0, diag_by_L[0], torch.where(valid_by_L[1], diag_by_L[1], q85_t)),
                )
            else:
                diag_shingle_t = torch.stack(diag_by_L, dim=0).mean(dim=0)

            packed = torch.stack([
                diag_shingle_t,
                q85_t,
                global_max_t,
                g_flat_t.float(),
                best_qf_t.float(),
                best_rf_t.float(),
                has_any_L.float(),
            ], dim=1).tolist()

            for bi, orig_i in enumerate(sub_idx):
                ds, q85_v, gm_v, gf_v, qf_v, rf_v, has_f = packed[bi]
                qi_g, ri_g = divmod(int(gf_v), max_nref)
                b_qf = int(qf_v) if has_f > 0.5 else None
                b_rf = int(rf_v) if has_f > 0.5 else None
                _, _, ref_starts, ref_duration = candidates[orig_i]
                results[orig_i] = _finalize_v8_score(
                    float(ds), float(q85_v), float(gm_v), b_qf, b_rf,
                    qi_g, ri_g, ref_starts, ref_duration, local_frames, Nq,
                )

    if dev.type == 'cuda':
        try:
            if torch.cuda.mem_get_info(dev)[0] < 400 * 1024 * 1024:
                torch.cuda.empty_cache()
        except Exception:
            pass
    return [r for r in results if r is not None]


class ScalableTwoStageIndex:
    """Two-stage FAISS/NumPy global recall + disk-memmap float16 local rerank index."""

    def __init__(
        self,
        storage_dir: Path,
        dimension: int = 256,
        shingle_lengths: Sequence[int] = (8, 16),
        hnsw_threshold: int = 1000,
        hnsw_m: int = 32,
    ):
        self.storage_dir = Path(storage_dir)
        self.local_dir = self.storage_dir / 'local_fp16'
        self.local_dir.mkdir(parents=True, exist_ok=True)
        self.dimension = int(dimension)
        self.shingle_lengths = tuple(int(x) for x in shingle_lengths)
        self.hnsw_threshold = int(hnsw_threshold)
        self.hnsw_m = int(hnsw_m)
        self.slope_tables = build_diag_slope_tables(self.shingle_lengths)

        self._global_chunks: List[np.ndarray] = []
        self._chunk_song_ids: List[str] = []
        self._chunk_local_idx: List[int] = []
        self._song_meta: Dict[str, dict] = {}
        self._matrix: Optional[np.ndarray] = None
        self._faiss_index = None
        self._index_type: str = 'numpy_exact'
        self._song_list: List[str] = []
        self._chunk_song_idx: Optional[np.ndarray] = None
        self._chunk_local_arr: Optional[np.ndarray] = None
        total_ram_bytes = 0
        try:
            if os.name == 'nt':
                import ctypes
                class _MEM(ctypes.Structure):
                    _fields_ = [('len', ctypes.c_ulong), ('load', ctypes.c_ulong), ('totPhys', ctypes.c_ulonglong), ('availPhys', ctypes.c_ulonglong), ('totPage', ctypes.c_ulonglong), ('availPage', ctypes.c_ulonglong), ('totVirt', ctypes.c_ulonglong), ('availVirt', ctypes.c_ulonglong), ('availExt', ctypes.c_ulonglong)]
                _m = _MEM(len=ctypes.sizeof(_MEM))
                ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(_m))
                total_ram_bytes = int(_m.totPhys)
            elif hasattr(os, 'sysconf'):
                total_ram_bytes = int(os.sysconf('SC_PHYS_PAGES')) * int(os.sysconf('SC_PAGE_SIZE'))
        except Exception:
            total_ram_bytes = 0

        self._local_ram_cache: Dict[str, np.ndarray] = {}
        self._local_ram_bytes: int = 0
        self._max_ram_cache_bytes: int = (192 * 1024 * 1024) if (0 < total_ram_bytes <= 12 * 1024 ** 3) else (512 * 1024 * 1024)
        self._cuda_cache: 'OrderedDict[str, Tuple[torch.Tensor, torch.Tensor, int]]' = OrderedDict()
        self._cuda_cache_bytes: int = 0
        max_cuda_bytes = 512 * 1024 * 1024
        if torch is not None and torch.cuda.is_available():
            try:
                free_vram, total_vram = torch.cuda.mem_get_info()
                if total_vram <= int(6.5 * 1024 ** 3):
                    # Reserve ~1.0 GB for PyTorch/desktop/long-query batch ops; split rest safely across mix & vocal.
                    usable = max(512 * 1024 * 1024, int(free_vram) - int(1.0 * 1024 ** 3))
                    max_cuda_bytes = min(1100 * 1024 * 1024, usable // 2)
                else:
                    max_cuda_bytes = min(2048 * 1024 * 1024, max(512 * 1024 * 1024, int(total_vram * 0.20)))
            except Exception:
                pass
        self._max_cuda_cache_bytes: int = max_cuda_bytes
        self._hub_bias: Dict[str, float] = {}

    @property
    def backend(self) -> str:
        if self._faiss_index is not None:
            return self._index_type
        return 'numpy_exact'

    @property
    def song_count(self) -> int:
        return len(self._song_meta)

    def memmap_path(self, song_id: str) -> Path:
        return self.local_dir / f'{song_id}.npy'

    def has_valid_memmap(self, song_id: str, expected_frames: int) -> bool:
        path = self.memmap_path(song_id)
        if not path.is_file():
            return False
        try:
            with path.open('rb') as stream:
                version = np.lib.format.read_magic(stream)
                reader = np.lib.format.read_array_header_2_0 if version[0] >= 2 else np.lib.format.read_array_header_1_0
                shape, _, dtype = reader(stream)
            return shape == (int(expected_frames), self.dimension) and np.dtype(dtype) == np.dtype(np.float16)
        except Exception:
            return False

    def add_song(
        self,
        song_id: str,
        global_embeddings: np.ndarray,
        local_embeddings: Optional[np.ndarray] = None,
        expected_local_frames: Optional[int] = None,
    ) -> None:
        g = np.asarray(global_embeddings, dtype=np.float32)
        if g.ndim != 2 or g.shape[1] != self.dimension or not len(g):
            raise ValueError(f'Expected global_embeddings [chunks, {self.dimension}], got {g.shape}')
        norms = np.linalg.norm(g, axis=1, keepdims=True)
        g = g / np.maximum(norms, 1e-8)

        self._global_chunks.append(g)
        self._chunk_song_ids.extend([song_id] * len(g))
        self._chunk_local_idx.extend(range(len(g)))

        local_path = self.memmap_path(song_id)
        saved_local: Optional[str] = None
        if local_embeddings is not None:
            loc = np.asarray(local_embeddings, dtype=np.float16)
            if loc.ndim != 2 or loc.shape[1] != self.dimension or not len(loc):
                raise ValueError(f'Expected local_embeddings [frames, {self.dimension}], got {loc.shape}')
            if not self.has_valid_memmap(song_id, len(loc)):
                tmp = self.local_dir / f'{song_id}.{os.getpid()}.tmp.npy'
                try:
                    np.save(tmp, loc)
                    os.replace(tmp, local_path)
                finally:
                    tmp.unlink(missing_ok=True)
            saved_local = str(local_path)
        elif expected_local_frames is not None and self.has_valid_memmap(song_id, expected_local_frames):
            saved_local = str(local_path)

        self._song_meta[song_id] = {
            'song_id': song_id,
            'num_chunks': int(len(g)),
            'local_file': saved_local,
        }
        old = self._local_ram_cache.pop(song_id, None)
        if old is not None:
            self._local_ram_bytes = max(0, self._local_ram_bytes - int(old.nbytes))
        old_gpu = self._cuda_cache.pop(song_id, None)
        if old_gpu is not None:
            self._cuda_cache_bytes = max(0, self._cuda_cache_bytes - int(old_gpu[2]))
        self._matrix = None
        self._faiss_index = None

    def load_local_memmap(self, song_id: str) -> Optional[np.ndarray]:
        cached = self._local_ram_cache.get(song_id)
        if cached is not None:
            return cached
        meta = self._song_meta.get(song_id)
        local_file = meta.get('local_file') if meta else None
        if not local_file:
            return None
        path = Path(local_file)
        if not path.is_file():
            return None
        mm = np.load(path, mmap_mode='r')
        if self._local_ram_bytes + int(mm.nbytes) <= self._max_ram_cache_bytes:
            arr = np.array(mm, dtype=np.float16, copy=True)
            del mm
            self._local_ram_cache[song_id] = arr
            self._local_ram_bytes += int(arr.nbytes)
            return arr
        return mm

    def inherit_caches(
        self,
        previous: Optional['ScalableTwoStageIndex'],
        exclude_sids: Optional[Iterable[str]] = None,
    ) -> Tuple[int, int]:
        """Reuse in-memory RAM and CUDA tensor caches from a previous index instance."""
        if previous is None:
            return 0, 0
        excluded = set(exclude_sids or ())
        self._max_ram_cache_bytes = previous._max_ram_cache_bytes
        self._max_cuda_cache_bytes = previous._max_cuda_cache_bytes

        reused_ram = 0
        self._local_ram_cache = {}
        self._local_ram_bytes = 0
        for sid, arr in previous._local_ram_cache.items():
            if sid in self._song_meta and sid not in excluded:
                self._local_ram_cache[sid] = arr
                self._local_ram_bytes += int(arr.nbytes)
                reused_ram += 1

        reused_cuda = 0
        self._cuda_cache = OrderedDict()
        self._cuda_cache_bytes = 0
        for sid, (ref_g, ref_l, nbytes) in previous._cuda_cache.items():
            if sid in self._song_meta and sid not in excluded:
                self._cuda_cache[sid] = (ref_g, ref_l, int(nbytes))
                self._cuda_cache_bytes += int(nbytes)
                reused_cuda += 1
        return reused_ram, reused_cuda

    def preload_ram_cache(self, only_sids: Optional[Iterable[str]] = None) -> int:
        """Warm RAM cache with local float16 memmaps up to the configured byte budget."""
        targets = self._song_meta if only_sids is None else [s for s in only_sids if s in self._song_meta]
        loaded = 0
        for sid in targets:
            if sid in self._local_ram_cache:
                continue
            before = self._local_ram_bytes
            arr = self.load_local_memmap(sid)
            if arr is None or self._local_ram_bytes == before:
                if self._local_ram_bytes >= self._max_ram_cache_bytes:
                    break
                continue
            loaded += 1
        return loaded

    def _put_cuda_cache(self, song_id: str, ref_g: 'torch.Tensor', ref_l: 'torch.Tensor', need_bytes: int) -> None:
        if need_bytes > self._max_cuda_cache_bytes:
            return
        while self._cuda_cache and (self._cuda_cache_bytes + need_bytes > self._max_cuda_cache_bytes):
            _, (_, _, evicted_bytes) = self._cuda_cache.popitem(last=False)
            self._cuda_cache_bytes = max(0, self._cuda_cache_bytes - int(evicted_bytes))
        self._cuda_cache[song_id] = (ref_g, ref_l, need_bytes)
        self._cuda_cache_bytes += need_bytes

    def load_cuda_pair(
        self,
        song_id: str,
        device: 'torch.device',
        global_arr: Optional[np.ndarray] = None,
        local_fallback: Optional[np.ndarray] = None,
    ) -> Optional[Tuple['torch.Tensor', 'torch.Tensor']]:
        """Return `(ref_global_fp16, ref_local_fp16)` on GPU, caching with LRU eviction."""
        assert torch is not None
        cached = self._cuda_cache.get(song_id)
        if cached is not None and cached[0].device == device:
            self._cuda_cache.move_to_end(song_id)
            return cached[0], cached[1]
        if global_arr is None:
            return None
        mm = self.load_local_memmap(song_id)
        if mm is not None:
            loc_np = mm if (not isinstance(mm, np.memmap) and mm.dtype == np.float16 and mm.flags.writeable) else np.array(mm, dtype=np.float16, copy=True)
            del mm
        elif local_fallback is not None:
            loc_np = np.array(local_fallback, dtype=np.float16, copy=True)
        else:
            return None
        g_np = np.array(global_arr, dtype=np.float16, copy=True)
        need_bytes = int(g_np.nbytes + loc_np.nbytes)
        ref_g = torch.from_numpy(g_np).to(device, non_blocking=True)
        ref_l = torch.from_numpy(loc_np).to(device, non_blocking=True)
        self._put_cuda_cache(song_id, ref_g, ref_l, need_bytes)
        return ref_g, ref_l

    def load_cuda_batch(
        self,
        song_ids: Sequence[str],
        device: 'torch.device',
        songs_by_id: Dict[str, dict],
        emb_key: str = 'embeddings',
        loc_key: str = 'local_embeddings',
    ) -> Dict[str, Tuple['torch.Tensor', 'torch.Tensor']]:
        """Fetch `(ref_g, ref_l)` for a shortlist once, reading disk misses in parallel."""
        assert torch is not None
        out: Dict[str, Tuple['torch.Tensor', 'torch.Tensor']] = {}
        misses: List[str] = []
        for sid in song_ids:
            if sid in out:
                continue
            cached = self._cuda_cache.get(sid)
            if cached is not None and cached[0].device == device:
                self._cuda_cache.move_to_end(sid)
                out[sid] = (cached[0], cached[1])
            elif sid in songs_by_id and emb_key in songs_by_id[sid]:
                misses.append(sid)

        if not misses:
            return out

        def _read_miss(sid: str):
            song = songs_by_id[sid]
            meta = self._song_meta.get(sid)
            local_file = meta.get('local_file') if meta else None
            loc_np = None
            cached_ram = self._local_ram_cache.get(sid)
            if cached_ram is not None:
                loc_np = cached_ram
            elif local_file and Path(local_file).is_file():
                loc_np = np.array(np.load(local_file, mmap_mode='r'), dtype=np.float16, copy=True)
            elif song.get(loc_key) is not None:
                loc_np = np.array(song[loc_key], dtype=np.float16, copy=True)
            if loc_np is None:
                return sid, None, None
            g_np = np.array(song[emb_key], dtype=np.float16, copy=True)
            return sid, g_np, loc_np

        if len(misses) > 4:
            with ThreadPoolExecutor(max_workers=min(6, len(misses))) as ex:
                loaded = list(ex.map(_read_miss, misses))
        else:
            loaded = [_read_miss(sid) for sid in misses]

        for sid, g_np, loc_np in loaded:
            if g_np is None or loc_np is None:
                continue
            need_bytes = int(g_np.nbytes + loc_np.nbytes)
            ref_g = torch.from_numpy(g_np).to(device, non_blocking=True)
            ref_l = torch.from_numpy(loc_np).to(device, non_blocking=True)
            self._put_cuda_cache(sid, ref_g, ref_l, need_bytes)
            out[sid] = (ref_g, ref_l)
        return out

    def preload_cuda_cache(
        self,
        device: 'torch.device',
        songs_by_id: Dict[str, dict],
        emb_key: str = 'embeddings',
        only_sids: Optional[Iterable[str]] = None,
    ) -> int:
        """Preload gallery float16 tensors into GPU VRAM up to budget."""
        if torch is None or device.type != 'cuda':
            return 0
        targets = self._song_meta if only_sids is None else [s for s in only_sids if s in self._song_meta]
        loaded = 0
        stop_threshold = int(self._max_cuda_cache_bytes * 0.96)
        for sid in targets:
            if self._cuda_cache_bytes >= stop_threshold:
                break
            if sid in self._cuda_cache:
                continue
            song = songs_by_id.get(sid)
            if not song or emb_key not in song:
                continue
            prev_len = len(self._cuda_cache)
            before = self._cuda_cache_bytes
            self.load_cuda_pair(sid, device, song[emb_key])
            if len(self._cuda_cache) <= prev_len and self._cuda_cache_bytes <= before:
                break
            loaded += 1
        return loaded

    def hub_bias(self, song_id: str) -> float:
        """Return zero-centered gallery hubness bias for static CSLS correction."""
        return float(self._hub_bias.get(song_id, 0.0))

    def _compute_hub_bias(self, max_songs: int = 1000, top_k: int = 20) -> Dict[str, float]:
        """Compute per-song gallery hubness (mean top-k similarity to non-self chunks), zero-centered."""
        n_songs = len(self._song_list)
        if n_songs < 2 or n_songs > max_songs or self._matrix is None or self._chunk_song_idx is None:
            return {}
        raw_hub: Dict[str, float] = {}
        if torch is not None and torch.cuda.is_available():
            try:
                dev = torch.device('cuda')
                mat = torch.from_numpy(self._matrix).to(dev, dtype=torch.float16)
                mat_t = mat.T
                sidx = torch.from_numpy(self._chunk_song_idx).to(dev)
                for si, sid in enumerate(self._song_list):
                    mask = sidx == si
                    other = (mat[mask] @ mat_t).float()[:, ~mask]
                    if other.numel() == 0:
                        raw_hub[sid] = 0.0
                    else:
                        k_eff = min(int(top_k), int(other.shape[1]))
                        raw_hub[sid] = float(torch.topk(other, k=k_eff, dim=1).values.mean().item())
            except Exception:
                raw_hub.clear()
        if not raw_hub:
            mat = self._matrix
            mat_t = mat.T
            sidx = self._chunk_song_idx
            for si, sid in enumerate(self._song_list):
                mask = sidx == si
                other = (mat[mask] @ mat_t)[:, ~mask]
                if other.size == 0:
                    raw_hub[sid] = 0.0
                else:
                    k_eff = min(int(top_k), int(other.shape[1]))
                    top_vals = np.partition(other, -k_eff, axis=1)[:, -k_eff:]
                    raw_hub[sid] = float(top_vals.mean())
        mean_h = float(np.mean(list(raw_hub.values())))
        return {sid: float(val - mean_h) for sid, val in raw_hub.items()}

    def build(self) -> None:
        if not self._global_chunks:
            self._matrix = np.empty((0, self.dimension), dtype=np.float32)
            self._faiss_index = None
            self._index_type = 'numpy_exact'
            self._song_list = []
            self._chunk_song_idx = np.empty(0, dtype=np.int32)
            self._chunk_local_arr = np.empty(0, dtype=np.int32)
            self._hub_bias = {}
            return
        self._matrix = np.ascontiguousarray(np.vstack(self._global_chunks), dtype=np.float32)
        self._song_list = list(self._song_meta.keys())
        sid_to_idx = {sid: idx for idx, sid in enumerate(self._song_list)}
        self._chunk_song_idx = np.array([sid_to_idx[sid] for sid in self._chunk_song_ids], dtype=np.int32)
        self._chunk_local_arr = np.array(self._chunk_local_idx, dtype=np.int32)
        use_hnsw = len(self._song_meta) >= self.hnsw_threshold and len(self._matrix) >= 512
        if faiss is not None:
            if use_hnsw:
                index = faiss.IndexHNSWFlat(self.dimension, self.hnsw_m, faiss.METRIC_INNER_PRODUCT)
                index.hnsw.efConstruction = 128
                index.hnsw.efSearch = 96
                self._index_type = 'faiss_hnsw'
            else:
                index = faiss.IndexFlatIP(self.dimension)
                self._index_type = 'faiss_flat_ip'
            index.add(self._matrix)
            self._faiss_index = index
        else:
            self._faiss_index = None
            self._index_type = 'numpy_exact'
        self._hub_bias = self._compute_hub_bias()

    def stage1_candidates_multi_shift(
        self,
        v8_queries: Dict[int, Tuple[np.ndarray, np.ndarray]],
        top_k_songs: Optional[int] = None,
        hub_alpha: float = 0.0,
    ) -> List[Tuple[str, float, int, int, int]]:
        """Run Stage-1 Global search across all pitch shifts using FAISS or exact NumPy."""
        if self._matrix is None:
            self.build()
        if self._matrix is None or not len(self._matrix):
            return []

        n_chunks = len(self._matrix)
        n_songs = len(self._song_list)
        assert self._chunk_song_idx is not None and self._chunk_local_arr is not None

        best_scores = np.full(n_songs, -np.inf, dtype=np.float32)
        best_qi = np.zeros(n_songs, dtype=np.int32)
        best_ri = np.zeros(n_songs, dtype=np.int32)
        best_sh = np.zeros(n_songs, dtype=np.int32)

        for sh, (qg_raw, _) in v8_queries.items():
            qg = np.asarray(qg_raw, dtype=np.float32)
            qg = np.ascontiguousarray(qg / np.maximum(np.linalg.norm(qg, axis=1, keepdims=True), 1e-8))
            sh_i = int(sh)

            if self._faiss_index is not None:
                target_k = top_k_songs if top_k_songs is not None else n_songs
                if self._index_type == 'faiss_flat_ip' and n_chunks <= 25000:
                    k_chunks = n_chunks
                else:
                    k_chunks = min(n_chunks, max(int(target_k) * 12, 2000))
                scores, indices = self._faiss_index.search(qg, k_chunks)
                flat_ids = indices.ravel()
                flat_sc = scores.ravel()
                valid = flat_ids >= 0
                if not np.any(valid):
                    continue
                v_ids = flat_ids[valid]
                v_sc = flat_sc[valid]
                v_qi = np.repeat(np.arange(len(qg), dtype=np.int32), k_chunks)[valid]
                v_sidx = self._chunk_song_idx[v_ids]
            else:
                sims = qg @ self._matrix.T
                np.clip(sims, -1.0, 1.0, out=sims)
                v_qi = sims.argmax(axis=0).astype(np.int32)
                v_sc = sims[v_qi, np.arange(n_chunks)]
                v_ids = np.arange(n_chunks, dtype=np.int32)
                v_sidx = self._chunk_song_idx

            # Vectorized per-song max reduction (ascending sort so last write per song is max)
            order = np.argsort(v_sc, kind='mergesort')
            s_ord = v_sidx[order]
            sc_ord = v_sc[order]
            qi_ord = v_qi[order]
            ri_ord = self._chunk_local_arr[v_ids[order]]

            sh_scores = np.full(n_songs, -np.inf, dtype=np.float32)
            sh_qi = np.zeros(n_songs, dtype=np.int32)
            sh_ri = np.zeros(n_songs, dtype=np.int32)
            sh_scores[s_ord] = sc_ord
            sh_qi[s_ord] = qi_ord
            sh_ri[s_ord] = ri_ord

            better = sh_scores > best_scores
            if np.any(better):
                best_scores[better] = sh_scores[better]
                best_qi[better] = sh_qi[better]
                best_ri[better] = sh_ri[better]
                best_sh[better] = sh_i

        valid_songs = np.flatnonzero(np.isfinite(best_scores))
        alpha = float(hub_alpha)
        ordered = [
            (
                self._song_list[int(si)],
                float(best_scores[si]) - (alpha * self.hub_bias(self._song_list[int(si)]) if alpha and self._hub_bias else 0.0),
                int(best_qi[si]),
                int(best_ri[si]),
                int(best_sh[si]),
            )
            for si in valid_songs
        ]
        ordered.sort(key=lambda row: (-row[1], row[0]))
        if top_k_songs is not None:
            return ordered[:int(top_k_songs)]
        return ordered
