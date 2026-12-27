"""SOTA Retrieval Scorers: Local Q85, Multi-Tempo Diagonal Shingle, CSLS Hubness, and MRR/Recall."""

from typing import Dict, Optional, Sequence, Tuple

import numpy as np
import torch
import torch.nn.functional as F

_DIAG_KERNELS: Dict[int, torch.Tensor] = {}


def _get_diagonal_kernels(lengths: Sequence[int] = (4, 8)) -> Dict[int, torch.Tensor]:
    for length in lengths:
        if length in _DIAG_KERNELS:
            continue
        slopes = [1.0, 0.8, 1.25] if length >= 5 else [1.0]
        width = int(round(max(slopes) * (length - 1))) + 1
        mats = []
        for s in slopes:
            mat = torch.zeros((length, width), dtype=torch.float32)
            for i in range(length):
                col = min(width - 1, int(round(s * i)))
                mat[i, col] = 1.0 / float(length)
            mats.append(mat)
        _DIAG_KERNELS[length] = torch.stack(mats, dim=0).unsqueeze(1)
    return {k: _DIAG_KERNELS[k] for k in lengths}


def local_q85_score(similarities: np.ndarray) -> float:
    """Top-85% mean of per-query-chunk max cosine similarity."""
    max_per_q = similarities.max(axis=1)
    if len(max_per_q) > 4:
        k = max(1, int(round(0.85 * len(max_per_q))))
        return float(np.partition(max_per_q, -k)[-k:].mean())
    return float(max_per_q.mean())


def diagonal_shingle_score(similarities: np.ndarray, lengths: Tuple[int, ...] = (4, 8)) -> float:
    """Multi-Tempo Diagonal Shingle Conv2D over chunk similarity matrix [Tq, Tr]."""
    tq, tr = similarities.shape
    if tq < 4:
        return float(similarities.max(axis=1).mean())
    kernels = _get_diagonal_kernels(lengths)
    sim_t = torch.from_numpy(np.ascontiguousarray(similarities, dtype=np.float32)).unsqueeze(0).unsqueeze(0)
    scores = []
    for length in lengths:
        kernel = kernels[length]
        if tq >= length and tr >= kernel.shape[-1]:
            conv_out = F.conv2d(sim_t, kernel)
            best_sh = conv_out.amax(dim=(1, 3)).squeeze(0)
            k_sh = max(1, int(round(0.80 * len(best_sh)))) if len(best_sh) > 2 else len(best_sh)
            scores.append(torch.topk(best_sh, k=k_sh).values.mean().item())
    return float(np.mean(scores)) if scores else float(similarities.max(axis=1).mean())


def apply_csls_hubness(
    score_matrix: np.ndarray,
    alpha: float = 0.25,
    top_k_hub: int = 50,
    query_songs: Optional[Sequence[str]] = None,
    gallery_songs: Optional[Sequence[str]] = None,
) -> np.ndarray:
    """Query-wise Z-score normalization minus song-balanced impostor hubness penalty.

    When ``query_songs`` and ``gallery_songs`` are provided, queries are first pooled to
    one mean Z-score vector per distinct query song and self-song pairs (``q_song == g_song``)
    are excluded from hubness estimation. This prevents songs with many true test queries
    (e.g., MIR-QBSH) from suffering false self-penalization relative to gallery distractors.
    """
    q_mean = score_matrix.mean(axis=1, keepdims=True)
    q_std = np.maximum(score_matrix.std(axis=1, keepdims=True), 1e-6)
    z_mat = (score_matrix - q_mean) / q_std

    if (
        query_songs is not None
        and gallery_songs is not None
        and len(query_songs) == z_mat.shape[0]
        and len(gallery_songs) == z_mat.shape[1]
    ):
        # Aggregate per distinct query song and mask self-matches so only impostor hubness counts.
        song_groups: Dict[str, list] = {}
        for qi, qs in enumerate(query_songs):
            song_groups.setdefault(str(qs), []).append(qi)
        uniq_q_songs = list(song_groups.keys())
        pooled = np.vstack([z_mat[song_groups[qs]].mean(axis=0, keepdims=True) for qs in uniq_q_songs])
        q_idx_map = {qs: idx for idx, qs in enumerate(uniq_q_songs)}
        for gj, gs in enumerate(gallery_songs):
            qi = q_idx_map.get(str(gs))
            if qi is not None:
                pooled[qi, gj] = np.nan

        hubness = np.zeros((1, z_mat.shape[1]), dtype=z_mat.dtype)
        for gj in range(z_mat.shape[1]):
            col = pooled[:, gj]
            valid = col[~np.isnan(col)]
            if len(valid):
                valid_desc = np.sort(valid)[::-1]
                k = min(int(top_k_hub), len(valid_desc))
                hubness[0, gj] = valid_desc[:k].mean()
        return z_mat - alpha * hubness

    sorted_cols = np.sort(z_mat, axis=0)[::-1]
    k = min(int(top_k_hub), len(sorted_cols))
    hubness = sorted_cols[:k].mean(axis=0, keepdims=True)
    return z_mat - alpha * hubness


def retrieval_metrics(score_matrix: np.ndarray, target_indices: Sequence[int]) -> Dict[str, float]:
    """Compute micro MRR and Recall@1/5/10/20/50 from [N_queries, N_songs] score matrix."""
    ranks = []
    for qi, target in enumerate(target_indices):
        row = score_matrix[qi]
        greater = int((row > row[target]).sum())
        ranks.append(1 + greater)
    ranks_arr = np.asarray(ranks, dtype=np.float64)
    out = {"mrr": float(np.mean(1.0 / ranks_arr))}
    for k in (1, 5, 10, 20, 50):
        out[f"recall_at_{k}"] = float(np.mean(ranks_arr <= k))
    return out
