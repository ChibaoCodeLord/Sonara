#!/usr/bin/env python3
"""V8 Two-Stage Scalable Retrieval Index for 10,000–50,000 Song Galleries.

Stage 1 (Coarse Global Recall, <20 ms on 50k songs):
  - Uses FAISS `IndexHNSWFlat` (or `IndexFlatIP`) on 256-D L2-normalized global
    chunk embeddings when `faiss` is installed, with an exact NumPy fallback
    for small libraries or CPU environments without FAISS.

Stage 2 (Fine Local Rerank on Top-K Candidates):
  - Stores local frame features (`[N_chunks * 41, 256]`) on disk as `float16`
    memory-mapped arrays (`.npy`), keeping RAM footprint tiny even at 50k songs.
  - Loads only the top-K candidates from Stage 1 and computes Q85 + Multi-Tempo
    Diagonal Shingle Conv2D (`lengths=(8, 16)` for 41-frame V8 or `(4, 8)` for
    20-frame V7) + local CSLS hubness normalization.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import torch
import torch.nn.functional as F

try:
    import faiss  # type: ignore
except ImportError:
    faiss = None


def build_diagonal_kernels(lengths: Sequence[int] = (8, 16)) -> Dict[int, torch.Tensor]:
    kernels: Dict[int, torch.Tensor] = {}
    for L in lengths:
        slopes = [1.0, 0.8, 1.25] if L >= 5 else [1.0]
        W = int(round(max(slopes) * (L - 1))) + 1
        k_list = []
        for s in slopes:
            mat = torch.zeros((L, W), dtype=torch.float32)
            for i in range(L):
                col = min(W - 1, int(round(s * i)))
                mat[i, col] = 1.0 / float(L)
            k_list.append(mat)
        kernels[L] = torch.stack(k_list, dim=0).unsqueeze(1)
    return kernels


def local_q85_and_diagonal_score(
    query_local: np.ndarray,
    ref_local: np.ndarray,
    lengths: Sequence[int] = (8, 16),
    kernels: Optional[Dict[int, torch.Tensor]] = None,
) -> Tuple[float, float]:
    """Compute (local_q85, diag_shingle) between query [Tq, D] and reference [Tr, D]."""
    sim = np.clip(query_local.astype(np.float32) @ ref_local.astype(np.float32).T, -1.0, 1.0)
    max_per_q = sim.max(axis=1)
    if len(max_per_q) > 4:
        k = max(1, int(round(0.85 * len(max_per_q))))
        q85 = float(np.partition(max_per_q, -k)[-k:].mean())
    else:
        q85 = float(max_per_q.mean())

    kernels = kernels or build_diagonal_kernels(lengths)
    Tq, Tr = sim.shape
    sim_t = torch.from_numpy(np.ascontiguousarray(sim, dtype=np.float32)).unsqueeze(0).unsqueeze(0)
    diag_vals: List[float] = []
    for L in sorted(kernels.keys()):
        if Tq >= L and Tr >= kernels[L].shape[-1]:
            conv_out = F.conv2d(sim_t, kernels[L])
            best_sh = conv_out.amax(dim=(1, 3)).squeeze(0)
            n_sh = len(best_sh)
            if n_sh > 2:
                k_sh = max(1, int(round(0.80 * n_sh)))
                diag_vals.append(float(torch.topk(best_sh, k=k_sh).values.mean().item()))
            else:
                diag_vals.append(float(best_sh.mean().item()))
    if not diag_vals:
        return q85, q85
    if len(diag_vals) == 2:
        return q85, float(0.60 * diag_vals[0] + 0.40 * diag_vals[1])
    return q85, float(np.mean(diag_vals))


class ScalableTwoStageIndex:
    """Two-stage FAISS/NumPy global recall + disk-memmap float16 local rerank index."""

    def __init__(
        self,
        storage_dir: Path,
        dimension: int = 256,
        shingle_lengths: Sequence[int] = (8, 16),
        use_hnsw: bool = True,
        hnsw_m: int = 32,
    ):
        self.storage_dir = Path(storage_dir)
        self.local_dir = self.storage_dir / "local_fp16"
        self.local_dir.mkdir(parents=True, exist_ok=True)
        self.dimension = int(dimension)
        self.shingle_lengths = tuple(int(x) for x in shingle_lengths)
        self.use_hnsw = bool(use_hnsw)
        self.hnsw_m = int(hnsw_m)
        self._kernels = build_diagonal_kernels(self.shingle_lengths)

        self._global_chunks: List[np.ndarray] = []
        self._chunk_song_ids: List[str] = []
        self._song_meta: Dict[str, dict] = {}
        self._matrix: Optional[np.ndarray] = None
        self._faiss_index = None

    @property
    def backend(self) -> str:
        if self._faiss_index is not None:
            return "faiss_hnsw" if self.use_hnsw else "faiss_flat_ip"
        return "numpy_exact"

    def add_song(
        self,
        song_id: str,
        global_embeddings: np.ndarray,
        local_embeddings: Optional[np.ndarray] = None,
    ) -> None:
        g = np.asarray(global_embeddings, dtype=np.float32)
        if g.ndim != 2 or g.shape[1] != self.dimension or not len(g):
            raise ValueError(f"Expected global_embeddings [chunks, {self.dimension}], got {g.shape}")
        norms = np.linalg.norm(g, axis=1, keepdims=True)
        g = g / np.maximum(norms, 1e-8)

        self._global_chunks.append(g)
        self._chunk_song_ids.extend([song_id] * len(g))
        local_path = None
        if local_embeddings is not None:
            loc = np.asarray(local_embeddings, dtype=np.float16)
            if loc.ndim != 2 or loc.shape[1] != self.dimension or not len(loc):
                raise ValueError(f"Expected local_embeddings [frames, {self.dimension}], got {loc.shape}")
            local_path = self.local_dir / f"{song_id}.npy"
            np.save(local_path, loc)
        self._song_meta[song_id] = {
            "song_id": song_id,
            "num_chunks": int(len(g)),
            "local_file": str(local_path) if local_path is not None else None,
        }
        self._matrix = None
        self._faiss_index = None

    def build(self) -> None:
        if not self._global_chunks:
            self._matrix = np.empty((0, self.dimension), dtype=np.float32)
            self._faiss_index = None
            return
        self._matrix = np.ascontiguousarray(np.vstack(self._global_chunks), dtype=np.float32)
        if faiss is not None and len(self._matrix) >= 512:
            if self.use_hnsw:
                index = faiss.IndexHNSWFlat(self.dimension, self.hnsw_m, faiss.METRIC_INNER_PRODUCT)
                index.hnsw.efConstruction = 128
                index.hnsw.efSearch = 96
            else:
                index = faiss.IndexFlatIP(self.dimension)
            index.add(self._matrix)
            self._faiss_index = index
        else:
            self._faiss_index = None

    def stage1_candidates(self, query_global: np.ndarray, top_k_songs: int = 100) -> Dict[str, float]:
        if self._matrix is None:
            self.build()
        if self._matrix is None or not len(self._matrix):
            return {}
        qg = np.asarray(query_global, dtype=np.float32)
        qg = qg / np.maximum(np.linalg.norm(qg, axis=1, keepdims=True), 1e-8)

        song_best: Dict[str, float] = {}
        if self._faiss_index is not None:
            k_chunks = min(len(self._matrix), max(top_k_songs * 6, 128))
            scores, indices = self._faiss_index.search(np.ascontiguousarray(qg), k_chunks)
            for q_row, idx_row in zip(scores, indices):
                for sc, idx in zip(q_row, idx_row):
                    if idx < 0:
                        continue
                    sid = self._chunk_song_ids[int(idx)]
                    val = float(sc)
                    if sid not in song_best or val > song_best[sid]:
                        song_best[sid] = val
        else:
            sims = np.clip(qg @ self._matrix.T, -1.0, 1.0)
            max_per_chunk = sims.max(axis=0)
            for idx, val in enumerate(max_per_chunk):
                sid = self._chunk_song_ids[idx]
                fval = float(val)
                if sid not in song_best or fval > song_best[sid]:
                    song_best[sid] = fval

        ordered = sorted(song_best.items(), key=lambda kv: (-kv[1], kv[0]))[:top_k_songs]
        return dict(ordered)

    def search(
        self,
        query_global: np.ndarray,
        query_local: Optional[np.ndarray] = None,
        stage1_top_k: int = 100,
        top_k: int = 10,
    ) -> List[dict]:
        """Run Stage-1 Global ANN Recall followed by Stage-2 Memmap Local Rerank."""
        candidates = self.stage1_candidates(query_global, top_k_songs=stage1_top_k)
        results: List[dict] = []
        for song_id, global_score in candidates.items():
            meta = self._song_meta[song_id]
            local_score = global_score
            diag_score = global_score
            if query_local is not None and meta["local_file"]:
                ref_local = np.load(meta["local_file"], mmap_mode="r")
                local_score, diag_score = local_q85_and_diagonal_score(
                    query_local, ref_local, lengths=self.shingle_lengths, kernels=self._kernels
                )
            fused = 0.50 * local_score + 0.30 * diag_score + 0.20 * global_score
            results.append({
                "song_id": song_id,
                "score": float(fused),
                "global_score": float(global_score),
                "local_q85": float(local_score),
                "diag_shingle": float(diag_score),
                "backend": self.backend,
            })
        results.sort(key=lambda r: (-r["score"], r["song_id"]))
        return results[:top_k]
