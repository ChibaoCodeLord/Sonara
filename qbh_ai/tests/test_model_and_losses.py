import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import torch

from qbh_ml.losses.memory_bank import CrossBatchMemoryBank
from qbh_ml.losses.objectives import (
    in_batch_cosine_triplet_loss,
    local_alignment_triplet,
    memory_bank_supcon_loss,
    prototype_diversity_loss,
)
from qbh_ml.models.qbh_net import ModelEMA, QBHModel


class TestModelAndLosses(unittest.TestCase):
    def test_qbh_256d_forward_and_losses(self):
        model = QBHModel(num_classes=10, backbone_dim=128, embedding_dim=256)
        a = torch.randn(4, 1, 96, 83)
        p = torch.randn(4, 1, 96, 83)
        n = torch.randn(4, 1, 96, 83)
        labels = torch.tensor([0, 0, 1, 1])
        neg_labels = torch.tensor([2, 3, 4, 5])

        ga, la, lac_a, dom_a = model(a)
        gp, lp, _, _ = model(p)
        gn, ln, _, _ = model(n)

        self.assertEqual(ga.shape, (4, 256))
        self.assertEqual(la.shape, (4, 20, 256))
        self.assertEqual(lac_a.shape, (4, 10))
        self.assertEqual(dom_a.shape, (4,))

        bank = CrossBatchMemoryBank(capacity=4096)
        bank.enqueue(gp, labels)
        bank.enqueue(gn, neg_labels)

        l_trip = in_batch_cosine_triplet_loss(ga, gp, gn, labels, neg_labels, memory_bank=bank)
        l_sup = memory_bank_supcon_loss(ga, gp, labels, memory_bank=bank)
        l_lat = local_alignment_triplet(la, lp, ln, labels, neg_labels)
        l_proto = prototype_diversity_loss(model.lac.prototypes)

        total = l_trip + l_sup + l_lat + l_proto
        total.backward()
        self.assertTrue(torch.isfinite(total))

    def test_ema_update(self):
        model = QBHModel(num_classes=5, embedding_dim=256)
        ema = ModelEMA(model, decay=0.9)
        with torch.no_grad():
            for p in model.parameters():
                p.add_(1.0)
        ema.update(model)
        diff = sum((a - b).abs().sum().item() for a, b in zip(model.parameters(), ema.ema_model.parameters()))
        self.assertGreater(diff, 0.0)


if __name__ == "__main__":
    unittest.main()
