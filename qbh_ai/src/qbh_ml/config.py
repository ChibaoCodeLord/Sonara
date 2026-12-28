"""Configuration dataclasses and YAML loader."""

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List

import yaml


@dataclass
class AudioConfig:
    sample_rate: int = 16000
    chunk_seconds: float = 10.0
    hop_seconds: float = 3.0
    n_bins: int = 96
    hop_size: float = 0.04
    mean_size: int = 3
    target_frames: int = 83


@dataclass
class ModelConfig:
    input_dim: int = 96
    input_layer: str = "conv2d"
    local_frames: int = 20
    backbone_dim: int = 128
    embedding_dim: int = 256
    num_blocks: int = 6
    attention_dim: int = 256
    num_heads: int = 4
    dropout: float = 0.1
    num_subcenters: int = 3
    arcface_scale: float = 32.0
    arcface_margin: float = 0.25
    num_prototypes: int = 4
    lambda_grl: float = 0.2


@dataclass
class TrainingConfig:
    epochs: int = 25
    patience: int = 7
    head_warmup_epochs: int = 3
    freeze_blocks: int = 2
    gradual_unfreeze_epoch: int = 4
    songs_per_batch: int = 8
    samples_per_song: int = 2
    epoch_song_passes: int = 4
    accumulation_steps: int = 4
    lr_backbone: float = 1.0e-4
    lr_embed: float = 5.0e-5
    lr_heads: float = 5.0e-4
    lr_unfreeze_lower: float = 1.5e-5
    lr_unfreeze_upper: float = 5.0e-5
    weight_decay: float = 0.01
    grad_clip: float = 1.0
    use_amp: bool = True
    ema_decay: float = 0.995
    vocal_ratio: float = 0.75
    label_smoothing: float = 0.10


@dataclass
class LossConfig:
    memory_capacity: int = 4096
    margin: float = 0.20
    mining_top_k: int = 5
    global_triplet_weight: float = 1.0
    supcon_weight: float = 0.35
    supcon_temperature: float = 0.07
    lat_weight: float = 1.0
    sub_arcface_weight: float = 0.40
    lac_weight: float = 0.25
    grl_weight: float = 0.20
    prototype_diversity_weight: float = 0.05


@dataclass
class RetrievalConfig:
    csls_alpha: float = 0.25
    csls_top_k_hub: int = 50
    shortlist_top_k: int = 50
    shingle_lengths: List[int] = field(default_factory=lambda: [4, 8])


@dataclass
class QBHConfig:
    experiment_name: str = "qbh_v7_256d_mb4096"
    seed: int = 42
    device: str = "auto"
    audio: AudioConfig = field(default_factory=AudioConfig)
    model: ModelConfig = field(default_factory=ModelConfig)
    training: TrainingConfig = field(default_factory=TrainingConfig)
    losses: LossConfig = field(default_factory=LossConfig)
    retrieval: RetrievalConfig = field(default_factory=RetrievalConfig)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def load_config(path: str | Path) -> QBHConfig:
    """Load YAML configuration into a structured QBHConfig."""
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    return QBHConfig(
        experiment_name=raw.get("experiment_name", "qbh_v7_256d_mb4096"),
        seed=int(raw.get("seed", 42)),
        device=str(raw.get("device", "auto")),
        audio=AudioConfig(**raw.get("audio", {})),
        model=ModelConfig(**raw.get("model", {})),
        training=TrainingConfig(**raw.get("training", {})),
        losses=LossConfig(**raw.get("losses", {})),
        retrieval=RetrievalConfig(**raw.get("retrieval", {})),
    )
