"""QBH V7 Network: 256-D Projections, Sub-Center ArcFace, LAC, Domain GRL, and EMA."""

import copy
import math
from typing import Optional, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.autograd import Function

from .conformer import AttentiveStatisticsPooling, ConformerEncoder


class _GradientReversalFn(Function):
    @staticmethod
    def forward(ctx, x, lambda_val: float):
        ctx.lambda_val = lambda_val
        return x.view_as(x)

    @staticmethod
    def backward(ctx, grad_output):
        return -ctx.lambda_val * grad_output, None


class GradientReversalLayer(nn.Module):
    def __init__(self, lambda_val: float = 0.2):
        super().__init__()
        self.lambda_val = float(lambda_val)

    def set_lambda(self, lambda_val: float) -> None:
        self.lambda_val = float(lambda_val)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return _GradientReversalFn.apply(x, self.lambda_val)


class LocalDomainClassifier(nn.Module):
    """Adversarial domain head (Vocal vs Humming) over frame features."""

    def __init__(self, feature_dim: int = 256, hidden_dim: int = 64):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv1d(feature_dim, hidden_dim, kernel_size=3, padding=1),
            nn.ReLU(),
            nn.Conv1d(hidden_dim, 1, kernel_size=1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        logits = self.net(x.transpose(1, 2)).squeeze(1)  # [B, T]
        return logits.mean(dim=-1)


class LocalAlignmentClassifier(nn.Module):
    """Multi-prototype MaxMean local song classifier."""

    def __init__(self, num_classes: int, feature_dim: int = 256, num_prototypes: int = 4):
        super().__init__()
        self.prototypes = nn.Parameter(torch.randn(num_classes, num_prototypes, feature_dim))
        nn.init.xavier_uniform_(self.prototypes)

    def forward(self, local_feat: torch.Tensor) -> torch.Tensor:
        x = F.normalize(local_feat, p=2, dim=-1)  # [B, T, D]
        p = F.normalize(self.prototypes, p=2, dim=-1)  # [C, L, D]
        sim = torch.einsum("btd,cld->btcl", x, p)
        return sim.amax(dim=-1).mean(dim=1)  # [B, C]


class SubCenterArcFaceHead(nn.Module):
    """Sub-Center ArcFace (K sub-centers per song on unit hypersphere)."""

    def __init__(
        self,
        num_classes: int,
        feature_dim: int = 256,
        num_subcenters: int = 3,
        scale: float = 32.0,
        margin: float = 0.25,
    ):
        super().__init__()
        self.num_classes = num_classes
        self.num_subcenters = num_subcenters
        self.scale = float(scale)
        self.margin = float(margin)
        self.weight = nn.Parameter(torch.empty(num_classes, num_subcenters, feature_dim))
        nn.init.xavier_uniform_(self.weight)

        self.cos_m = math.cos(margin)
        self.sin_m = math.sin(margin)
        self.th = math.cos(math.pi - margin)
        self.mm = math.sin(math.pi - margin) * margin

    def forward(self, embeddings: torch.Tensor, labels: torch.Tensor) -> torch.Tensor:
        x = F.normalize(embeddings, p=2, dim=-1)
        w = F.normalize(self.weight, p=2, dim=-1)
        cosine = torch.einsum("bd,ckd->bck", x, w).amax(dim=-1).clamp(-1.0 + 1e-6, 1.0 - 1e-6)
        sine = torch.sqrt((1.0 - cosine * cosine).clamp_min(1e-6))
        phi = cosine * self.cos_m - sine * self.sin_m
        phi = torch.where(cosine > self.th, phi, cosine - self.mm)

        one_hot = F.one_hot(labels, num_classes=self.num_classes).to(dtype=cosine.dtype)
        logits = one_hot * phi + (1.0 - one_hot) * cosine
        return logits * self.scale


class QBHModel(nn.Module):
    """Complete Conformer-ByteHum V7 network with optional 128 -> 256/512 projection."""

    def __init__(
        self,
        num_classes: int,
        input_dim: int = 96,
        backbone_dim: int = 128,
        embedding_dim: int = 256,
        num_blocks: int = 6,
        attention_dim: int = 256,
        num_heads: int = 4,
        dropout: float = 0.1,
        num_subcenters: int = 3,
        arcface_scale: float = 32.0,
        arcface_margin: float = 0.25,
        num_prototypes: int = 4,
        lambda_grl: float = 0.2,
        input_layer: str = "conv2d",
    ):
        super().__init__()
        if embedding_dim not in (128, 256, 512):
            raise ValueError("embedding_dim must be 128, 256, or 512")
        self.backbone_dim = backbone_dim
        self.embedding_dim = embedding_dim
        self.input_layer = input_layer

        self.encoder = ConformerEncoder(
            input_dim=input_dim,
            attention_dim=attention_dim,
            output_dim=backbone_dim,
            num_blocks=num_blocks,
            num_heads=num_heads,
            dropout=dropout,
            input_layer=input_layer,
        )
        self.pool = AttentiveStatisticsPooling(channels=backbone_dim, attention_channels=backbone_dim)
        if embedding_dim == backbone_dim:
            self.local_projection = nn.Identity()
            self.global_projection = nn.Identity()
        else:
            self.local_projection = nn.Linear(backbone_dim, embedding_dim)
            self.global_projection = nn.Linear(backbone_dim, embedding_dim)
            nn.init.orthogonal_(self.local_projection.weight)
            nn.init.zeros_(self.local_projection.bias)
            nn.init.orthogonal_(self.global_projection.weight)
            nn.init.zeros_(self.global_projection.bias)

        self.grl = GradientReversalLayer(lambda_val=lambda_grl)
        self.domain_classifier = LocalDomainClassifier(feature_dim=embedding_dim)
        self.lac = LocalAlignmentClassifier(
            num_classes=num_classes, feature_dim=embedding_dim, num_prototypes=num_prototypes
        )
        self.sub_arcface = SubCenterArcFaceHead(
            num_classes=num_classes,
            feature_dim=embedding_dim,
            num_subcenters=num_subcenters,
            scale=arcface_scale,
            margin=arcface_margin,
        )

    def _prepare_input(self, x: torch.Tensor) -> torch.Tensor:
        if x.dim() == 4:
            x = x.squeeze(1)
        if x.dim() == 3 and x.shape[1] == 96 and x.shape[2] != 96:
            x = x.transpose(1, 2)  # [B, T, 96]
        return x

    def extract_backbone_features(self, x: torch.Tensor) -> torch.Tensor:
        return self.encoder(self._prepare_input(x))

    def extract_features(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        backbone = self.extract_backbone_features(x)
        local_feat = F.normalize(self.local_projection(backbone), p=2, dim=-1)
        global_emb = F.normalize(self.global_projection(self.pool(backbone)), p=2, dim=-1)
        return global_emb, local_feat

    def forward(
        self, x: torch.Tensor, compute_lac: bool = True, compute_domain: bool = True
    ) -> Tuple[torch.Tensor, torch.Tensor, Optional[torch.Tensor], Optional[torch.Tensor]]:
        global_emb, local_feat = self.extract_features(x)
        lac_logits = self.lac(local_feat) if compute_lac else None
        domain_logits = self.domain_classifier(self.grl(local_feat)) if compute_domain else None
        return global_emb, local_feat, lac_logits, domain_logits

    def freeze_lower_layers(self, num_blocks: int = 2, freeze_embed: bool = True) -> None:
        for p in self.encoder.embed.parameters():
            p.requires_grad_(not freeze_embed)
        for i, block in enumerate(self.encoder.encoders):
            req = i >= num_blocks
            for p in block.parameters():
                p.requires_grad_(req)


class ModelEMA:
    """Exponential Moving Average copy of model weights for smooth validation."""

    def __init__(self, model: nn.Module, decay: float = 0.995):
        self.decay = float(decay)
        self.ema_model = copy.deepcopy(model).eval()
        for p in self.ema_model.parameters():
            p.requires_grad_(False)

    @torch.no_grad()
    def update(self, model: nn.Module) -> None:
        d = self.decay
        for ema_p, cur_p in zip(self.ema_model.parameters(), model.parameters()):
            ema_p.data.mul_(d).add_(cur_p.data, alpha=1.0 - d)
        for ema_b, cur_b in zip(self.ema_model.buffers(), model.buffers()):
            ema_b.copy_(cur_b)
