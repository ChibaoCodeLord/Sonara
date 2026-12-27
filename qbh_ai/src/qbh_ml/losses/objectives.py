"""V7 Metric Learning Objectives: Triplet + Memory Bank SupCon + LAT + Prototype Diversity."""

from typing import Optional, Tuple

import torch
import torch.nn.functional as F

from .memory_bank import CrossBatchMemoryBank


def _topk_masked_mean(values: torch.Tensor, mask: torch.Tensor, top_k: int) -> Tuple[torch.Tensor, torch.Tensor]:
    masked = values.masked_fill(~mask, float("-inf"))
    k = min(int(top_k), masked.shape[1])
    top_values = torch.topk(masked, k=k, dim=1).values
    finite = torch.isfinite(top_values)
    total = torch.where(finite, top_values, torch.zeros_like(top_values)).sum(dim=1, keepdim=True)
    count = finite.sum(dim=1, keepdim=True)
    return total / count.clamp_min(1), count > 0


def in_batch_cosine_triplet_loss(
    emb_a: torch.Tensor,
    emb_p: torch.Tensor,
    emb_n: torch.Tensor,
    song_ids: torch.Tensor,
    neg_song_ids: torch.Tensor,
    margin: float = 0.20,
    memory_bank: Optional[CrossBatchMemoryBank] = None,
    hardest_ratio: float = 0.5,
    top_k: int = 5,
) -> torch.Tensor:
    """Semi-hard/hard curriculum triplet loss over batch + Memory Bank."""
    cos_pos = torch.sum(emb_a * emb_p, dim=-1, keepdim=True)
    cand_emb = [emb_n, emb_p, emb_a]
    cand_ids = [neg_song_ids, song_ids, song_ids]
    if memory_bank is not None:
        mem_emb, mem_ids = memory_bank.candidates(emb_a.device, emb_a.dtype)
        if mem_emb is not None:
            cand_emb.append(mem_emb)
            cand_ids.append(mem_ids)

    candidates = torch.cat(cand_emb, dim=0)
    labels = torch.cat(cand_ids, dim=0)
    sims = torch.mm(emb_a, candidates.T)
    valid_neg = song_ids.unsqueeze(1) != labels.unsqueeze(0)

    hard_sim, has_hard = _topk_masked_mean(sims, valid_neg, top_k)
    semi_mask = valid_neg & (sims < cos_pos) & (sims > (cos_pos - margin))
    semi_sim, has_semi = _topk_masked_mean(sims, semi_mask, top_k)
    selected_neg = (1.0 - hardest_ratio) * torch.where(has_semi, semi_sim, hard_sim) + hardest_ratio * hard_sim
    if not bool(has_hard.all()):
        raise RuntimeError("No valid negatives in batch after masking song IDs.")
    return F.relu(selected_neg - cos_pos + margin).mean()


def memory_bank_supcon_loss(
    emb_a: torch.Tensor,
    emb_p: torch.Tensor,
    song_ids: torch.Tensor,
    memory_bank: Optional[CrossBatchMemoryBank] = None,
    temperature: float = 0.07,
) -> torch.Tensor:
    """Multi-Positive Supervised Contrastive Loss across all Memory Bank negatives."""
    cand_emb = [emb_p]
    cand_ids = [song_ids]
    if memory_bank is not None:
        mem_emb, mem_ids = memory_bank.candidates(emb_a.device, emb_a.dtype)
        if mem_emb is not None:
            cand_emb.append(mem_emb)
            cand_ids.append(mem_ids)

    all_cand = torch.cat(cand_emb, dim=0)
    all_ids = torch.cat(cand_ids, dim=0)
    logits = torch.mm(emb_a, all_cand.T) / temperature
    logits = logits - logits.max(dim=1, keepdim=True).values.detach()

    pos_mask = song_ids.unsqueeze(1) == all_ids.unsqueeze(0)
    log_prob = logits - torch.log(torch.exp(logits).sum(dim=1, keepdim=True).clamp_min(1e-12))
    pos_count = pos_mask.sum(dim=1).clamp_min(1)
    loss = -(pos_mask.to(log_prob.dtype) * log_prob).sum(dim=1) / pos_count
    return loss.mean()


def local_alignment_triplet(
    anchor: torch.Tensor,
    positive: torch.Tensor,
    negative: torch.Tensor,
    song_ids: torch.Tensor,
    neg_song_ids: torch.Tensor,
    margin: float = 0.20,
    hardest_ratio: float = 0.5,
    top_k: int = 5,
) -> torch.Tensor:
    """Vectorized query-directed MaxMean triplet loss on frame sequences."""
    anchor, positive, negative = [F.normalize(x, dim=-1) for x in (anchor, positive, negative)]
    pos_score = torch.bmm(anchor, positive.transpose(1, 2)).max(-1).values.mean(-1, keepdim=True)
    candidates = torch.cat([positive, negative], dim=0)
    labels = torch.cat([song_ids, neg_song_ids], dim=0)
    valid = song_ids.unsqueeze(1) != labels.unsqueeze(0)

    sims = torch.einsum("btc,nsc->bnts", anchor, candidates).max(dim=-1).values.mean(dim=-1)
    hard_score, has_hard = _topk_masked_mean(sims, valid, top_k)
    semi_mask = valid & (sims < pos_score) & (sims > pos_score - margin)
    semi_score, has_semi = _topk_masked_mean(sims, semi_mask, top_k)
    selected = (1.0 - hardest_ratio) * torch.where(has_semi, semi_score, hard_score) + hardest_ratio * hard_score
    if not bool(has_hard.all()):
        raise RuntimeError("No valid LAT negatives in batch.")
    return F.relu(selected - pos_score + margin).mean()


def prototype_diversity_loss(prototypes: torch.Tensor) -> torch.Tensor:
    """Discourage LAC prototypes or Sub-Center weights from collapsing."""
    normed = F.normalize(prototypes, p=2, dim=-1)
    gram = torch.matmul(normed, normed.transpose(-1, -2))
    eye = torch.eye(gram.shape[-1], device=gram.device, dtype=gram.dtype).unsqueeze(0)
    off_diag = (gram - eye) * (1.0 - eye)
    denom = max(1, gram.shape[0] * gram.shape[1] * (gram.shape[1] - 1))
    return off_diag.square().sum() / denom
