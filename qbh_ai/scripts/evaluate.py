"""CLI evaluation script computing MRR and Recall@K with CSLS + Diagonal Shingle."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np
import torch

from qbh_ml.audio.cqt import AudioPreprocessor, CQTExtractor
from qbh_ml.config import load_config
from qbh_ml.data.dataset import load_manifest
from qbh_ml.models.qbh_net import QBHModel
from qbh_ml.retrieval.scoring import apply_csls_hubness, diagonal_shingle_score, local_q85_score, retrieval_metrics


@torch.inference_mode()
def encode_audio(model: QBHModel, path: str, prep: AudioPreprocessor, cqt: CQTExtractor, device: torch.device) -> np.ndarray:
    wave = prep.load_wave(path)
    chunks = torch.stack([cqt.extract(c) for c in prep.slice_into_chunks(wave)]).to(device)
    g, _ = model.extract_features(chunks)
    return g.cpu().numpy()


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate QBH checkpoint")
    parser.add_argument("--config", default="configs/v7_256d.yaml")
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--manifest", required=True)
    args = parser.parse_args()

    cfg = load_config(args.config)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    records = load_manifest(args.manifest)
    songs = sorted({r["song"] for r in records})

    ckpt = torch.load(args.checkpoint, map_location="cpu", weights_only=False)
    model = QBHModel(
        num_classes=len(songs),
        embedding_dim=cfg.model.embedding_dim,
        input_layer=cfg.model.input_layer,
    ).to(device).eval()
    model.load_state_dict(ckpt["model_state_dict"], strict=False)

    prep = AudioPreprocessor(cfg.audio.sample_rate, cfg.audio.chunk_seconds, cfg.audio.hop_seconds)
    cqt = CQTExtractor(cfg.audio.sample_rate, cfg.audio.n_bins, 12, cfg.audio.hop_size, cfg.audio.mean_size, cfg.audio.target_frames)

    gallery = {r["song"]: encode_audio(model, r["ref_paths"][0], prep, cqt, device) for r in records if r.get("ref_paths")}
    gallery_songs = sorted(gallery)
    song_to_col = {s: i for i, s in enumerate(gallery_songs)}

    score_mat = np.zeros((len(records), len(gallery_songs)), dtype=np.float32)
    targets = []
    for qi, row in enumerate(records):
        q_emb = encode_audio(model, row["query_path"], prep, cqt, device)
        targets.append(song_to_col[row["song"]])
        for sj, sname in enumerate(gallery_songs):
            sims = np.clip(q_emb @ gallery[sname].T, -1.0, 1.0)
            score_mat[qi, sj] = 0.70 * local_q85_score(sims) + 0.30 * diagonal_shingle_score(sims)

    csls_mat = apply_csls_hubness(
        score_mat,
        alpha=cfg.retrieval.csls_alpha,
        top_k_hub=cfg.retrieval.csls_top_k_hub,
        query_songs=[r["song"] for r in records],
        gallery_songs=gallery_songs,
    )
    print("Raw metrics:", retrieval_metrics(score_mat, targets))
    print("CSLS metrics:", retrieval_metrics(csls_mat, targets))


if __name__ == "__main__":
    main()
