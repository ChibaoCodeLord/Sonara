"""Contiguous embedding index with optional FAISS acceleration."""

from typing import Dict, List, Tuple

import numpy as np


class VectorIndex:
    """Exact cosine chunk index supporting arbitrary embedding dimensions (128/256/512)."""

    def __init__(self, dimension: int = 256):
        self.dimension = int(dimension)
        self._matrix = np.empty((0, self.dimension), dtype=np.float32)
        self._size = 0
        self.slices: Dict[str, slice] = {}
        self.chunk_to_song: List[str] = []

    @property
    def matrix(self) -> np.ndarray:
        return self._matrix[: self._size]

    def add_song(self, song_id: str, embeddings: np.ndarray) -> slice:
        arr = np.asarray(embeddings, dtype=np.float32)
        if arr.ndim != 2 or arr.shape[1] != self.dimension or len(arr) == 0:
            raise ValueError(f"Expected [N, {self.dimension}] embeddings, got {arr.shape}")
        if not np.isfinite(arr).all():
            raise ValueError("Embeddings contain NaN/Inf")
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        arr = arr / np.maximum(norms, 1e-8)

        needed = self._size + len(arr)
        if needed > len(self._matrix):
            cap = max(needed, max(32, len(self._matrix) * 2))
            buf = np.empty((cap, self.dimension), dtype=np.float32)
            if self._size:
                buf[: self._size] = self._matrix[: self._size]
            self._matrix = buf

        start = self._size
        self._matrix[start:needed] = arr
        self._size = needed
        sl = slice(start, needed)
        self.slices[song_id] = sl
        self.chunk_to_song.extend([song_id] * len(arr))
        return sl

    def search_chunks(self, query_embeddings: np.ndarray, top_k_songs: int = 50) -> List[Tuple[str, float]]:
        """Fast Stage-1 shortlist by max chunk similarity per song."""
        q = np.asarray(query_embeddings, dtype=np.float32)
        q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-8)
        sims = np.clip(q @ self.matrix.T, -1.0, 1.0)
        song_scores = [(sid, float(sims[:, sl].max(axis=1).mean())) for sid, sl in self.slices.items()]
        song_scores.sort(key=lambda x: -x[1])
        return song_scores[:top_k_songs]
