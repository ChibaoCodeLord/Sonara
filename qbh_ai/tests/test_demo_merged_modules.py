import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np
import torch

from qbh_ml.audio.query_dsp import process_query
from qbh_ml.data.feedback import FeedbackStore
from qbh_ml.models.similarity_cnn import ResidualSimilarityCNN, SimilarityCNN
from qbh_ml.retrieval.melody_dtw import MelodyExtractor, align_melody, reciprocal_rank_fusion
from qbh_ml.retrieval.neural_reranker import NeuralReranker


class TestDemoMergedModules(unittest.TestCase):
    def test_serving_denoise_with_high_snr_and_muted_edges(self):
        from src.audio.query_processing import process_query as process_serving

        t = np.arange(80000) / 16000
        voice = 0.5 * np.sin(2 * np.pi * 220 * t)
        voice[t < 1.5] = 0
        wave = voice + np.random.default_rng(42).normal(0, 0.007, len(t))
        wave[:16000] = 0
        levels = []
        for strength in (0, 0.4, 0.85):
            audio, _ = process_serving(wave, {'noise_reduction': strength})
            levels.append(np.std(audio[17500:22500]) / np.std(audio[32000:]))
            self.assertGreater(np.corrcoef(audio[32000:], voice[32000:])[0, 1], 0.99)
        self.assertLess(levels[1], levels[0] * 0.8)
        self.assertLess(levels[2], levels[1])

    def test_query_dsp(self):
        sr = 16000
        t = np.linspace(0, 4.0, sr * 4, dtype=np.float32)
        wave = 0.5 * np.sin(2 * np.pi * 220.0 * t)
        processed, info = process_query(wave, {"trim_silence": True, "bandpass": True, "noise_reduction": 0.2})
        self.assertEqual(processed.dtype, np.float32)
        self.assertTrue(np.isfinite(processed).all())
        self.assertTrue(info["options"]["bandpass"])

    def test_melody_dtw_and_rrf(self):
        sr = 16000
        t = np.linspace(0, 3.0, sr * 3, dtype=np.float32)
        wave = 0.5 * np.sin(2 * np.pi * 261.63 * t)
        ext = MelodyExtractor()
        feat = ext.extract(wave, query=True)
        res = align_melody(feat, feat)
        self.assertTrue(res["available"])
        self.assertGreater(res["score"], 0.8)

        fused = reciprocal_rank_fusion({"emb": {"a": 0.9, "b": 0.5}, "mel": {"b": 0.8, "a": 0.6}})
        self.assertEqual(set(fused.keys()), {"a", "b"})

    def test_similarity_cnn_and_feedback_store(self):
        q = torch.randn(2, 8, 256)
        r = torch.randn(2, 12, 256)
        qm = torch.ones(2, 8, dtype=torch.bool)
        rm = torch.ones(2, 12, dtype=torch.bool)
        self.assertEqual(SimilarityCNN()(q, r, qm, rm).shape, (2,))
        self.assertEqual(ResidualSimilarityCNN()(q, r, qm, rm).shape, (2,))

        with tempfile.TemporaryDirectory() as tmp:
            store = FeedbackStore(Path(tmp))
            raw = np.zeros(16000, dtype=np.float32)
            sid = store.remember(raw, raw, {"results": [{"song_id": "s1", "title": "Song 1"}]}, [{"song_id": "s1", "title": "Song 1"}], {})
            self.assertIn(sid, store.pending)


if __name__ == "__main__":
    unittest.main()
