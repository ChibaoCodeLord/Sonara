"""CPU-backed FIFO Cross-Batch Memory Bank (capacity=4096)."""

from typing import Optional, Tuple

import torch
import torch.nn.functional as F


class CrossBatchMemoryBank:
    """FIFO memory bank stored on CPU RAM; zero gradient overhead."""

    def __init__(self, capacity: int = 4096):
        self.capacity = int(capacity)
        self.embeddings: Optional[torch.Tensor] = None
        self.song_ids: Optional[torch.Tensor] = None

    def __len__(self) -> int:
        return 0 if self.song_ids is None else int(self.song_ids.numel())

    def clear(self) -> None:
        self.embeddings = None
        self.song_ids = None

    @torch.no_grad()
    def enqueue(self, embeddings: torch.Tensor, song_ids: torch.Tensor) -> None:
        new_emb = F.normalize(embeddings.detach(), p=2, dim=-1).cpu()
        new_ids = song_ids.detach().long().cpu()
        if self.embeddings is None:
            self.embeddings = new_emb[-self.capacity :]
            self.song_ids = new_ids[-self.capacity :]
        else:
            self.embeddings = torch.cat([self.embeddings, new_emb], dim=0)[-self.capacity :]
            self.song_ids = torch.cat([self.song_ids, new_ids], dim=0)[-self.capacity :]

    def candidates(
        self, device: torch.device, dtype: torch.dtype
    ) -> Tuple[Optional[torch.Tensor], Optional[torch.Tensor]]:
        if self.embeddings is None or self.song_ids is None:
            return None, None
        return self.embeddings.to(device=device, dtype=dtype), self.song_ids.to(device=device)
