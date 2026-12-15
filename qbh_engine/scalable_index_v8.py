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

import os
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np

try:
    import faiss  # type: ignore
except ImportError:
    faiss = None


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

    for cols in cols_list:
        acc = sim[0:Tq_out, cols[0]:cols[0] + Tg_out].copy()
        for i in range(1, L):
            acc += sim[i:i + Tq_out, cols[i]:cols[i] + Tg_out]
        acc *= inv_L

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
        if Tq >= L and Tr >= W:
            val, q_pos, r_pos = fast_diag_shingle_matrix(sim, L, tables)
            diag_vals.append(val)
            best_q_frame = q_pos
            best_r_frame = r_pos

    if not diag_vals:
        diag_shingle = q85
    elif len(diag_vals) == 2:
        diag_shingle = float(0.60 * diag_vals[0] + 0.40 * diag_vals[1])
    else:
        diag_shingle = float(np.mean(diag_vals))

    fused_diag = float(0.50 * q85 + 0.30 * diag_shingle + 0.20 * global_max)
    v8_sota = float(0.70 * diag_shingle + 0.30 * fused_diag)

    if best_r_frame is not None and len(ref_starts) > 0:
        chunk_idx = min(len(ref_starts) - 1, best_r_frame // max(1, local_frames))
        sub_offset = ((best_r_frame % max(1, local_frames)) / max(1, local_frames)) * 10.0
        match_start = min(max(0.0, float(ref_duration) - 1.0), float(ref_starts[chunk_idx]) + sub_offset)
        q_chunk = min(max(0, (best_q_frame or 0) // max(1, local_frames)), max(0, len(q_global) - 1))
    else:
        match_start = float(ref_starts[ri_g]) if len(ref_starts) else 0.0
        q_chunk = int(qi_g)
    return v8_sota, diag_shingle, fused_diag, q85, global_max, match_start, q_chunk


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
        self._matrix = None
        self._faiss_index = None

    def load_local_memmap(self, song_id: str) -> Optional[np.ndarray]:
        meta = self._song_meta.get(song_id)
        local_file = meta.get('local_file') if meta else None
        if not local_file:
            return None
        path = Path(local_file)
        if not path.is_file():
            return None
        return np.load(path, mmap_mode='r')

    def build(self) -> None:
        if not self._global_chunks:
            self._matrix = np.empty((0, self.dimension), dtype=np.float32)
            self._faiss_index = None
            self._index_type = 'numpy_exact'
            return
        self._matrix = np.ascontiguousarray(np.vstack(self._global_chunks), dtype=np.float32)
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

    def stage1_candidates_multi_shift(
        self,
        v8_queries: Dict[int, Tuple[np.ndarray, np.ndarray]],
        top_k_songs: Optional[int] = None,
    ) -> List[Tuple[str, float, int, int, int]]:
        """Run Stage-1 Global search across all pitch shifts using FAISS or exact NumPy.

        Returns sorted list of `(song_id, best_global_score, best_query_chunk_idx, best_ref_chunk_idx, best_shift)`.
        """
        if self._matrix is None:
            self.build()
        if self._matrix is None or not len(self._matrix):
            return []

        n_chunks = len(self._matrix)
        song_best: Dict[str, Tuple[float, int, int, int]] = {}

        for sh, (qg_raw, _) in v8_queries.items():
            qg = np.asarray(qg_raw, dtype=np.float32)
            qg = np.ascontiguousarray(qg / np.maximum(np.linalg.norm(qg, axis=1, keepdims=True), 1e-8))
            if self._faiss_index is not None:
                target_k = top_k_songs if top_k_songs is not None else len(self._song_meta)
                if self._index_type == 'faiss_flat_ip' and n_chunks <= 25000:
                    k_chunks = n_chunks
                else:
                    k_chunks = min(n_chunks, max(int(target_k) * 12, 2000))
                scores, indices = self._faiss_index.search(qg, k_chunks)
                for qi, (sc_row, id_row) in enumerate(zip(scores, indices)):
                    for sc, c_idx in zip(sc_row, id_row):
                        if c_idx < 0:
                            continue
                        idx_i = int(c_idx)
                        sid = self._chunk_song_ids[idx_i]
                        val = float(sc)
                        prev = song_best.get(sid)
                        if prev is None or val > prev[0]:
                            song_best[sid] = (val, qi, self._chunk_local_idx[idx_i], int(sh))
            else:
                sims = qg @ self._matrix.T
                np.clip(sims, -1.0, 1.0, out=sims)
                best_q_per_chunk = sims.argmax(axis=0)
                max_per_chunk = sims[best_q_per_chunk, np.arange(n_chunks)]
                for idx_i, val_raw in enumerate(max_per_chunk):
                    sid = self._chunk_song_ids[idx_i]
                    val = float(val_raw)
                    prev = song_best.get(sid)
                    if prev is None or val > prev[0]:
                        song_best[sid] = (val, int(best_q_per_chunk[idx_i]), self._chunk_local_idx[idx_i], int(sh))

        ordered = sorted(
            ((sid, sc, qi, ri, best_sh) for sid, (sc, qi, ri, best_sh) in song_best.items()),
            key=lambda row: (-row[1], row[0]),
        )
        if top_k_songs is not None:
            return ordered[:int(top_k_songs)]
        return ordered
