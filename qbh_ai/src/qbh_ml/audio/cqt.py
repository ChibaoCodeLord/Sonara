"""16kHz chunking and CoverHunter-compatible Log-CQT extractor."""

from typing import List

import librosa
import numpy as np
import soundfile as sf
import torch


class AudioPreprocessor:
    """Slice waveforms into fixed 10s chunks with 3s hop."""

    def __init__(self, sample_rate: int = 16000, chunk_seconds: float = 10.0, hop_seconds: float = 3.0):
        self.sample_rate = int(sample_rate)
        self.chunk_samples = int(round(chunk_seconds * sample_rate))
        self.hop_samples = int(round(hop_seconds * sample_rate))

    def load_wave(self, path: str, max_seconds: float = 1800.0) -> np.ndarray:
        y, sr = sf.read(path, dtype="float32", always_2d=True)
        if len(y) == 0:
            raise ValueError(f"Empty audio file: {path}")
        y = y.mean(axis=1)
        if sr != self.sample_rate:
            y = librosa.resample(y, orig_sr=sr, target_sr=self.sample_rate)
        if max_seconds is not None and len(y) > int(max_seconds * self.sample_rate):
            y = y[: int(max_seconds * self.sample_rate)]
        peak = float(np.max(np.abs(y)))
        if peak > 1e-6:
            y = y / max(0.001, peak) * 0.999
        return np.asarray(y, dtype=np.float32)

    def chunk_starts(self, length: int) -> List[int]:
        if length <= self.chunk_samples:
            return [0]
        starts = list(range(0, length - self.chunk_samples + 1, self.hop_samples))
        if starts[-1] + self.chunk_samples < length:
            starts.append(length - self.chunk_samples)
        return starts

    def slice_into_chunks(self, y: np.ndarray) -> List[np.ndarray]:
        chunks = []
        for start in self.chunk_starts(len(y)):
            seg = y[start : start + self.chunk_samples]
            if len(seg) < self.chunk_samples:
                seg = np.pad(seg, (0, self.chunk_samples - len(seg)))
            chunks.append(seg)
        return chunks


class CQTExtractor:
    """Extract log-CQT tensor [1, 96, 83] per 10s chunk."""

    def __init__(
        self,
        sample_rate: int = 16000,
        n_bins: int = 96,
        bins_per_octave: int = 12,
        hop_size: float = 0.04,
        mean_size: int = 3,
        target_frames: int = 83,
    ):
        self.sample_rate = int(sample_rate)
        self.n_bins = int(n_bins)
        self.bins_per_octave = int(bins_per_octave)
        self.hop_length = int(round(hop_size * sample_rate))
        self.mean_size = int(mean_size)
        self.target_frames = int(target_frames)

    def extract(self, chunk: np.ndarray) -> torch.Tensor:
        cqt = np.abs(
            librosa.cqt(
                y=np.asarray(chunk, dtype=np.float32),
                sr=self.sample_rate,
                hop_length=self.hop_length,
                n_bins=self.n_bins,
                bins_per_octave=self.bins_per_octave,
                fmin=27.5,
            )
        )
        log_cqt = np.log(np.maximum(cqt, 1e-9)).astype(np.float32)  # [96, T_raw]
        if self.mean_size > 1:
            t_new = log_cqt.shape[1] // self.mean_size
            if t_new > 0:
                log_cqt = log_cqt[:, : t_new * self.mean_size].reshape(self.n_bins, t_new, self.mean_size).mean(axis=2)
        if log_cqt.shape[1] < self.target_frames:
            pad_w = self.target_frames - log_cqt.shape[1]
            log_cqt = np.pad(log_cqt, ((0, 0), (0, pad_w)), mode="edge")
        elif log_cqt.shape[1] > self.target_frames:
            log_cqt = log_cqt[:, : self.target_frames]
        return torch.from_numpy(log_cqt).unsqueeze(0)  # [1, 96, 83]
