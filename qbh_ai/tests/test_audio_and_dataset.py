import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np
import torch

from qbh_ml.audio.augment import UnifiedQBHAugmenter, apply_cqt_pitch_shift
from qbh_ml.audio.cqt import AudioPreprocessor, CQTExtractor
from qbh_ml.data.dataset import TripletQBHDataset
from qbh_ml.data.sampler import SongBalancedBatchSampler


class TestAudioAndDataset(unittest.TestCase):
    def test_cqt_and_augmenter(self):
        prep = AudioPreprocessor(sample_rate=16000, chunk_seconds=10.0, hop_seconds=3.0)
        cqt = CQTExtractor(sample_rate=16000, n_bins=96, hop_size=0.04, mean_size=3, target_frames=83)
        wave = np.sin(2 * np.pi * 440.0 * np.linspace(0, 10.0, 160000, dtype=np.float32))
        chunks = prep.slice_into_chunks(wave)
        self.assertEqual(len(chunks), 1)
        feat = cqt.extract(chunks[0])
        self.assertEqual(feat.shape, (1, 96, 83))

        shifted = apply_cqt_pitch_shift(feat, 4)
        self.assertEqual(shifted.shape, (1, 96, 83))
        aug = UnifiedQBHAugmenter()(feat)
        self.assertEqual(aug.shape, (1, 96, 83))
        self.assertTrue(torch.isfinite(aug).all())

    def test_dataset_and_sampler(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            records = []
            for s in range(4):
                q_path = tmp_dir / f"q_{s}.pt"
                r_path = tmp_dir / f"r_{s}.pt"
                torch.save([torch.randn(1, 96, 83)], q_path)
                torch.save([torch.randn(1, 96, 83) for _ in range(3)], r_path)
                for _ in range(2):
                    records.append({"song": f"song_{s}", "query_path": str(q_path), "ref_paths": [str(r_path)]})

            ds = TripletQBHDataset(records)
            item = ds[0]
            self.assertIn("anchor_clean", item)
            self.assertIn("anchor", item)
            self.assertEqual(item["anchor"].shape, (1, 96, 83))

            sampler = SongBalancedBatchSampler(records, songs_per_batch=2, samples_per_song=2, passes=1)
            batches = list(sampler)
            self.assertEqual(len(batches), 2)
            self.assertEqual(len(batches[0]), 4)


if __name__ == "__main__":
    unittest.main()
