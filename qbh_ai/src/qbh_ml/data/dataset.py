"""Manifest-based dataset returning clean & augmented anchors for accurate positive alignment."""

import json
import random
from pathlib import Path
from typing import Dict, List, Optional

import torch
from torch.utils.data import Dataset

from ..audio.augment import UnifiedQBHAugmenter
from ..audio.cqt import AudioPreprocessor, CQTExtractor


def load_manifest(path: str | Path) -> List[Dict]:
    """Load JSON manifest of songs/queries: [{song, query_path, ref_paths, vocal_paths}]."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("Manifest must be a JSON list of records.")
    return data


class TripletQBHDataset(Dataset):
    """Dataset supporting precomputed CQT tensors or raw audio files."""

    def __init__(
        self,
        records: List[Dict],
        preprocessor: Optional[AudioPreprocessor] = None,
        cqt_extractor: Optional[CQTExtractor] = None,
        augmenter: Optional[UnifiedQBHAugmenter] = None,
        vocal_ratio: float = 0.65,
    ):
        self.records = records
        self.songs = sorted({r["song"] for r in records})
        self.song_to_idx = {s: i for i, s in enumerate(self.songs)}
        self.prep = preprocessor or AudioPreprocessor()
        self.cqt = cqt_extractor or CQTExtractor()
        self.augmenter = augmenter or UnifiedQBHAugmenter()
        self.vocal_ratio = float(vocal_ratio)

        self.refs_by_song: Dict[str, List[str]] = {}
        for r in records:
            self.refs_by_song.setdefault(r["song"], []).extend(r.get("ref_paths", []))
        self.refs_by_song = {s: sorted(set(paths)) for s, paths in self.refs_by_song.items()}
        self._cqt_cache: Dict[str, List[torch.Tensor]] = {}

    def load_cqts(self, path: str) -> List[torch.Tensor]:
        if path in self._cqt_cache:
            return self._cqt_cache[path]
        p = Path(path)
        if p.suffix == ".pt":
            loaded = torch.load(p, map_location="cpu", weights_only=True)
            chunks = [t.float() for t in loaded]
        else:
            wave = self.prep.load_wave(str(p))
            chunks = [self.cqt.extract(c) for c in self.prep.slice_into_chunks(wave)]
        self._cqt_cache[path] = chunks
        return chunks

    def __len__(self) -> int:
        return len(self.records)

    def __getitem__(self, index: int) -> Dict:
        row = self.records[index]
        song = row["song"]
        anchor_clean = random.choice(self.load_cqts(row["query_path"])).clone()
        anchor_aug = self.augmenter(anchor_clean)

        vocals = row.get("vocal_paths") or []
        refs = row.get("ref_paths") or self.refs_by_song[song]
        pos_path = random.choice(vocals if (vocals and random.random() < self.vocal_ratio) else refs)

        neg_candidates = [s for s in self.songs if s != song]
        neg_song = random.choice(neg_candidates)
        neg_path = random.choice(self.refs_by_song[neg_song])
        neg_cqt = random.choice(self.load_cqts(neg_path)).clone()

        return {
            "anchor_clean": anchor_clean,
            "anchor": anchor_aug,
            "positive_path": pos_path,
            "negative": neg_cqt,
            "song_idx": torch.tensor(self.song_to_idx[song], dtype=torch.long),
            "negative_song_idx": torch.tensor(self.song_to_idx[neg_song], dtype=torch.long),
        }
