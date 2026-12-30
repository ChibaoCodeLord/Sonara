"""Trainer with Warm-Start, Head-Warmup, Memory Bank 4096, SupCon, and EMA."""

import math
from pathlib import Path
from typing import Dict, Optional, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader
from tqdm import tqdm

from ..config import QBHConfig
from ..data.dataset import TripletQBHDataset
from ..losses.memory_bank import CrossBatchMemoryBank
from ..losses.objectives import (
    in_batch_cosine_triplet_loss,
    local_alignment_triplet,
    memory_bank_supcon_loss,
    prototype_diversity_loss,
)
from ..models.qbh_net import ModelEMA, QBHModel


class QBHTrainer:
    """Orchestrates V7 256-D + Memory Bank 4096 training."""

    def __init__(self, cfg: QBHConfig, model: QBHModel, dataset: TripletQBHDataset, device: torch.device):
        self.cfg = cfg
        self.model = model.to(device)
        self.dataset = dataset
        self.device = device
        self.memory = CrossBatchMemoryBank(capacity=cfg.losses.memory_capacity)
        self.ema = ModelEMA(self.model, decay=cfg.training.ema_decay)

        head_keywords = ("lac", "domain_classifier", "sub_arcface", "local_projection", "global_projection")
        self.head_params = [p for n, p in self.model.named_parameters() if any(k in n for k in head_keywords)]
        self.head_param_ids = {id(p) for p in self.head_params}
        backbone_params = [p for p in self.model.parameters() if id(p) not in self.head_param_ids]

        self.optimizer = torch.optim.AdamW(
            [
                {"params": backbone_params, "lr": cfg.training.lr_backbone},
                {"params": self.head_params, "lr": cfg.training.lr_heads},
            ],
            weight_decay=cfg.training.weight_decay,
        )
        self.scaler = torch.amp.GradScaler("cuda", enabled=(cfg.training.use_amp and device.type == "cuda"))

    def load_warmstart(self, ckpt_path: str | Path) -> None:
        state = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        sd = state.get("model_state_dict", state)
        own = self.model.state_dict()
        filtered = {k: v for k, v in sd.items() if k in own and tuple(own[k].shape) == tuple(v.shape)}
        missing, _ = self.model.load_state_dict(filtered, strict=False)
        print(f"[Warm-Start] Loaded {len(filtered)} tensors; initialized fresh: {len(missing)} tensors")

    @torch.no_grad()
    def _select_aligned_positives(self, positive_paths, anchor_clean: torch.Tensor) -> torch.Tensor:
        """Align positive 10s chunks using the clean anchor BEFORE heavy augmentation."""
        was_training = self.model.training
        self.model.eval()
        ag, al = self.model.extract_features(anchor_clean.to(self.device))
        selected = []
        for idx, path in enumerate(positive_paths):
            chunks = self.dataset.load_cqts(path)
            batch_c = torch.stack(chunks).to(self.device)
            cg, cl = self.model.extract_features(batch_c)
            local_sim = torch.einsum("td,nsd->nts", al[idx], cl).amax(dim=-1).mean(dim=-1)
            global_sim = cg @ ag[idx]
            best_i = int(torch.argmax(0.5 * (global_sim + local_sim)).item())
            selected.append(chunks[best_i].clone())
        self.model.train(was_training)
        return torch.stack(selected).to(self.device)

    def _compute_loss(self, outputs, labels: torch.Tensor, neg_labels: torch.Tensor) -> Tuple[torch.Tensor, tuple]:
        ga, gp, gn = [out[0].float() for out in outputs]
        la, lp, ln = [out[1].float() for out in outputs]
        lc = self.cfg.losses

        triplet = in_batch_cosine_triplet_loss(
            ga, gp, gn, labels, neg_labels,
            margin=lc.margin, memory_bank=self.memory, hardest_ratio=0.5, top_k=lc.mining_top_k,
        )
        supcon = memory_bank_supcon_loss(
            ga, gp, labels, memory_bank=self.memory, temperature=lc.supcon_temperature
        )
        lat = local_alignment_triplet(
            la, lp, ln, labels, neg_labels, margin=lc.margin, hardest_ratio=0.5, top_k=lc.mining_top_k
        )
        sub_arc = torch.stack(
            [F.cross_entropy(self.model.sub_arcface(v, tgt), tgt) for v, tgt in zip((ga, gp, gn), (labels, labels, neg_labels))]
        ).mean()
        lac = torch.stack(
            [F.cross_entropy(out[2].float(), tgt) for out, tgt in zip(outputs, (labels, labels, neg_labels))]
        ).mean()
        domain = torch.stack(
            [
                F.binary_cross_entropy_with_logits(out[3].float(), torch.full_like(out[3].float(), tgt))
                for out, tgt in zip(outputs, (1.0, 0.0, 0.0))
            ]
        ).mean()
        proto = prototype_diversity_loss(self.model.lac.prototypes.float()) + prototype_diversity_loss(
            self.model.sub_arcface.weight.float()
        )
        total = (
            lc.global_triplet_weight * triplet
            + lc.supcon_weight * supcon
            + lc.lat_weight * lat
            + lc.sub_arcface_weight * sub_arc
            + lc.lac_weight * lac
            + lc.grl_weight * domain
            + lc.prototype_diversity_weight * proto
        )
        return total, (ga, gp, gn)

    def train_epoch(self, loader: DataLoader, epoch: int) -> float:
        head_only = epoch <= self.cfg.training.head_warmup_epochs
        if head_only:
            for p in self.model.parameters():
                p.requires_grad_(id(p) in self.head_param_ids)
        elif epoch >= self.cfg.training.gradual_unfreeze_epoch:
            self.model.freeze_lower_layers(num_blocks=0, freeze_embed=False)
            for p in self.model.parameters():
                p.requires_grad_(True)
        else:
            self.model.freeze_lower_layers(num_blocks=self.cfg.training.freeze_blocks, freeze_embed=True)

        self.model.train()
        self.optimizer.zero_grad(set_to_none=True)
        total_loss = 0.0
        accum = max(1, self.cfg.training.accumulation_steps)

        for step, batch in enumerate(tqdm(loader, desc=f"Epoch {epoch}", leave=False)):
            progress = ((epoch - 1) * len(loader) + step) / max(1, self.cfg.training.epochs * len(loader))
            self.model.grl.set_lambda(self.cfg.model.lambda_grl * (2.0 / (1.0 + math.exp(-10.0 * progress)) - 1.0))

            a = batch["anchor"].to(self.device)
            n = batch["negative"].to(self.device)
            labels = batch["song_idx"].to(self.device)
            neg_labels = batch["negative_song_idx"].to(self.device)
            p = self._select_aligned_positives(batch["positive_path"], batch["anchor_clean"])

            with torch.amp.autocast("cuda", enabled=(self.cfg.training.use_amp and self.device.type == "cuda")):
                outputs = [self.model(x) for x in (a, p, n)]
                loss, globals_ = self._compute_loss(outputs, labels, neg_labels)

            self.scaler.scale(loss / accum).backward()
            self.memory.enqueue(torch.cat(globals_), torch.cat((labels, labels, neg_labels)))
            total_loss += float(loss.detach())

            if (step + 1) % accum == 0 or (step + 1) == len(loader):
                self.scaler.unscale_(self.optimizer)
                nn.utils.clip_grad_norm_(self.model.parameters(), self.cfg.training.grad_clip)
                self.scaler.step(self.optimizer)
                self.scaler.update()
                self.optimizer.zero_grad(set_to_none=True)
                self.ema.update(self.model)

        return total_loss / max(1, len(loader))

    def save_checkpoint(self, path: str | Path, epoch: int, use_ema: bool = True) -> None:
        target = self.ema.ema_model if use_ema else self.model
        torch.save(
            {
                "epoch": epoch,
                "model_state_dict": target.state_dict(),
                "config": self.cfg.to_dict(),
            },
            path,
        )
