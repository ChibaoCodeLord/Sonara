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
