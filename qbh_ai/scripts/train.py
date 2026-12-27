"""CLI entrypoint for training QBH V7 (256-D + Memory Bank 4096 + SupCon + EMA)."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import torch
from torch.utils.data import DataLoader

from qbh_ml.audio.cqt import AudioPreprocessor, CQTExtractor
from qbh_ml.config import load_config
from qbh_ml.data.dataset import TripletQBHDataset, load_manifest
from qbh_ml.data.sampler import SongBalancedBatchSampler
from qbh_ml.engine.trainer import QBHTrainer
from qbh_ml.models.qbh_net import QBHModel


def main() -> None:
    parser = argparse.ArgumentParser(description="Train QBH V7 model")
    parser.add_argument("--config", default="configs/v7_256d.yaml", help="Path to YAML config")
    parser.add_argument("--manifest", help="Path to training manifest JSON")
    parser.add_argument("--warmstart", default=None, help="Optional V6.2/V6.1 checkpoint path")
    parser.add_argument("--output-dir", default="outputs", help="Directory to save checkpoints")
    parser.add_argument("--dry-run", action="store_true", help="Run a synthetic forward/backward sanity check")
    args = parser.parse_args()

    cfg = load_config(args.config)
    torch.manual_seed(cfg.seed)
    device = torch.device("cuda" if (cfg.device == "auto" and torch.cuda.is_available()) else "cpu")

    if args.dry_run:
        model = QBHModel(
            num_classes=16,
            input_dim=cfg.model.input_dim,
            backbone_dim=cfg.model.backbone_dim,
            embedding_dim=cfg.model.embedding_dim,
            num_blocks=cfg.model.num_blocks,
            attention_dim=cfg.model.attention_dim,
            input_layer=cfg.model.input_layer,
        ).to(device)
        x = torch.randn(4, 1, 96, 83, device=device)
        g, l, lac, dom = model(x)
        print(f"[Dry-Run OK] global={tuple(g.shape)}, local={tuple(l.shape)}, lac={tuple(lac.shape)}, dom={tuple(dom.shape)}")
        return

    if not args.manifest:
        raise ValueError("--manifest is required unless --dry-run is specified.")

    records = load_manifest(args.manifest)
    prep = AudioPreprocessor(cfg.audio.sample_rate, cfg.audio.chunk_seconds, cfg.audio.hop_seconds)
    cqt = CQTExtractor(cfg.audio.sample_rate, cfg.audio.n_bins, 12, cfg.audio.hop_size, cfg.audio.mean_size, cfg.audio.target_frames)
    dataset = TripletQBHDataset(records, preprocessor=prep, cqt_extractor=cqt, vocal_ratio=cfg.training.vocal_ratio)
    sampler = SongBalancedBatchSampler(
        records,
        songs_per_batch=cfg.training.songs_per_batch,
        samples_per_song=cfg.training.samples_per_song,
        passes=cfg.training.epoch_song_passes,
    )
    loader = DataLoader(dataset, batch_sampler=sampler, num_workers=0)

    model = QBHModel(
        num_classes=len(dataset.songs),
        input_dim=cfg.model.input_dim,
        backbone_dim=cfg.model.backbone_dim,
        embedding_dim=cfg.model.embedding_dim,
        num_blocks=cfg.model.num_blocks,
        attention_dim=cfg.model.attention_dim,
        num_heads=cfg.model.num_heads,
        dropout=cfg.model.dropout,
        num_subcenters=cfg.model.num_subcenters,
        arcface_scale=cfg.model.arcface_scale,
        arcface_margin=cfg.model.arcface_margin,
        num_prototypes=cfg.model.num_prototypes,
        lambda_grl=cfg.model.lambda_grl,
        input_layer=cfg.model.input_layer,
    )
    trainer = QBHTrainer(cfg, model, dataset, device)
    if args.warmstart:
        trainer.load_warmstart(args.warmstart)

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for epoch in range(1, cfg.training.epochs + 1):
        avg_loss = trainer.train_epoch(loader, epoch)
        print(f"Epoch {epoch}/{cfg.training.epochs} | loss={avg_loss:.4f} | memory_bank={len(trainer.memory)}")
        trainer.save_checkpoint(out_dir / "qbh_last.pth", epoch, use_ema=True)


if __name__ == "__main__":
    main()
