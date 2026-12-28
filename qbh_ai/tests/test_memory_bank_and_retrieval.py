import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np
import torch

from qbh_ml.losses.memory_bank import CrossBatchMemoryBank
from qbh_ml.retrieval.index import VectorIndex
from qbh_ml.retrieval.scoring import (
    apply_csls_hubness,
    diagonal_shingle_score,
    local_q85_score,
    retrieval_metrics,
)


class TestMemoryBankAndRetrieval(unittest.TestCase):
    def test_memory_bank_fifo_4096(self):
        bank = CrossBatchMemoryBank(capacity=4096)
        for step in range(10):
            emb = torch.randn(500, 256)
            ids = torch.arange(500) + step
            bank.enqueue(emb, ids)
        self.assertEqual(len(bank), 4096)
        c_emb, c_ids = bank.candidates(torch.device("cpu"), torch.float32)
        self.assertEqual(c_emb.shape, (4096, 256))
        self.assertEqual(c_ids.shape, (4096,))

    def test_vector_index_and_scoring(self):
        idx = VectorIndex(dimension=256)
        rng = np.random.default_rng(42)
        song_a = rng.standard_normal((12, 256)).astype(np.float32)
        song_b = rng.standard_normal((12, 256)).astype(np.float32)
        idx.add_song("song_a", song_a)
        idx.add_song("song_b", song_b)

        shortlist = idx.search_chunks(song_a[:6], top_k_songs=2)
        self.assertEqual(shortlist[0][0], "song_a")

        sims = np.clip(song_a[:6] @ idx.matrix[idx.slices["song_a"]].T, -1.0, 1.0)
        self.assertGreater(local_q85_score(sims), 0.99)
        self.assertGreater(diagonal_shingle_score(sims), 0.99)

        score_mat = np.array([[0.9, 0.2, 0.1], [0.1, 0.85, 0.3]], dtype=np.float32)
        csls = apply_csls_hubness(score_mat, alpha=0.45, top_k_hub=2)
        metrics = retrieval_metrics(csls, [0, 1])
        self.assertEqual(metrics["recall_at_1"], 1.0)
        self.assertEqual(metrics["mrr"], 1.0)

    def test_csls_imbalanced_queries_does_not_self_penalize(self):
        # Song "mir_song" has 25 true queries (marginal margin over distractor), whereas distractor has 0 queries.
        n_q = 25
        scores = np.zeros((n_q, 3), dtype=np.float32)
        scores[:, 0] = 0.62  # true song
        scores[:, 1] = 0.58  # close distractor with 0 queries
        scores[:, 2] = 0.20
        csls_balanced = apply_csls_hubness(
            scores,
            alpha=0.45,
            top_k_hub=50,
            query_songs=["mir_song"] * n_q,
            gallery_songs=["mir_song", "distractor_a", "distractor_b"],
        )
        metrics = retrieval_metrics(csls_balanced, [0] * n_q)
        self.assertEqual(metrics["recall_at_1"], 1.0)
        self.assertEqual(metrics["mrr"], 1.0)


if __name__ == "__main__":
    unittest.main()
