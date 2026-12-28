"""CLI inference script: search a humming query against a folder of songs."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np
import torch

from qbh_ml.audio.cqt import AudioPreprocessor, CQTExtractor
from qbh_ml.config import load_config
from qbh_ml.models.qbh_net import QBHModel
from qbh_ml.retrieval.index import VectorIndex
from qbh_ml.retrieval.scoring import diagonal_shingle_score, local_q85_score

AUDIO_EXTS = {".wav", ".mp3", ".flac", ".ogg", ".m4a"}


@torch.inference_mode()
def main() -> None:
    parser = argparse.ArgumentParser(description="Search humming query against music folder")
    parser.add_argument("--config", default="configs/v7_256d.yaml")
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--library", required=True, help="Folder of reference audio files")
    parser.add_argument("--query", required=True, help="Humming query audio file")
    parser.add_argument("--top-k", type=int, default=5)
    args = parser.parse_args()

    cfg = load_config(args.config)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(args.checkpoint, map_location="cpu", weights_only=False)

    model = QBHModel(
        num_classes=1,
        embedding_dim=cfg.model.embedding_dim,
        input_layer=cfg.model.input_layer,
    ).to(device).eval()
    model.load_state_dict(ckpt["model_state_dict"], strict=False)

    prep = AudioPreprocessor(cfg.audio.sample_rate, cfg.audio.chunk_seconds, cfg.audio.hop_seconds)
    cqt = CQTExtractor(cfg.audio.sample_rate, cfg.audio.n_bins, 12, cfg.audio.hop_size, cfg.audio.mean_size, cfg.audio.target_frames)

    index = VectorIndex(dimension=cfg.model.embedding_dim)
    for audio_file in sorted(Path(args.library).iterdir()):
        if audio_file.suffix.lower() in AUDIO_EXTS:
            wave = prep.load_wave(str(audio_file))
            chunks = torch.stack([cqt.extract(c) for c in prep.slice_into_chunks(wave)]).to(device)
            emb, _ = model.extract_features(chunks)
            index.add_song(audio_file.stem, emb.cpu().numpy())

    q_wave = prep.load_wave(args.query)
    q_chunks = torch.stack([cqt.extract(c) for c in prep.slice_into_chunks(q_wave)]).to(device)
    q_emb, _ = model.extract_features(q_chunks)
    q_np = q_emb.cpu().numpy()

    shortlist = index.search_chunks(q_np, top_k_songs=cfg.retrieval.shortlist_top_k)
    ranked = []
    for song_id, _ in shortlist:
        ref_np = index.matrix[index.slices[song_id]]
        sims = np.clip(q_np @ ref_np.T, -1.0, 1.0)
        score = 0.70 * local_q85_score(sims) + 0.30 * diagonal_shingle_score(sims)
        ranked.append((song_id, score))
    ranked.sort(key=lambda x: -x[1])

    for rank, (song_id, score) in enumerate(ranked[: args.top_k], 1):
        print(f"{rank}. {song_id} | score={score:.4f}")


if __name__ == "__main__":
    main()
