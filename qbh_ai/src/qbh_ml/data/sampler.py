"""Song-balanced batch sampler for metric learning."""

import math
import random
from typing import Dict, Iterator, List

from torch.utils.data import Sampler


class SongBalancedBatchSampler(Sampler[List[int]]):
    """Draw `songs_per_batch` distinct songs and `samples_per_song` queries each."""

    def __init__(self, records: List[Dict], songs_per_batch: int = 8, samples_per_song: int = 2, passes: int = 1):
        self.songs_per_batch = int(songs_per_batch)
        self.samples_per_song = int(samples_per_song)
        self.passes = max(1, int(passes))

        self.song_to_indices: Dict[str, List[int]] = {}
        for idx, row in enumerate(records):
            self.song_to_indices.setdefault(row["song"], []).append(idx)
        self.songs = sorted(self.song_to_indices)
        if len(self.songs) < self.songs_per_batch:
            raise ValueError(f"Need at least {self.songs_per_batch} songs, found {len(self.songs)}")
        self.num_batches = self.passes * math.ceil(len(self.songs) / self.songs_per_batch)

    def __len__(self) -> int:
        return self.num_batches

    def __iter__(self) -> Iterator[List[int]]:
        for _ in range(self.passes):
            order = self.songs.copy()
            random.shuffle(order)
            for start in range(0, len(order), self.songs_per_batch):
                selected = order[start : start + self.songs_per_batch]
                batch: List[int] = []
                for song in selected:
                    indices = self.song_to_indices[song]
                    if len(indices) >= self.samples_per_song:
                        batch.extend(random.sample(indices, self.samples_per_song))
                    else:
                        batch.extend(random.choices(indices, k=self.samples_per_song))
                random.shuffle(batch)
                yield batch
