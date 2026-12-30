"""CQT-domain data augmentations without double pitch-shift overflow."""

import random

import torch
import torch.nn.functional as F


def apply_cqt_pitch_shift(cqt: torch.Tensor, shift_bins: int) -> torch.Tensor:
    """Shift CQT along frequency axis (dim -2), filling empty bins with floor value."""
    if shift_bins == 0:
        return cqt
    floor_val = cqt.min()
    shifted = torch.full_like(cqt, fill_value=floor_val)
    num_bins = cqt.shape[-2]
    if shift_bins > 0 and shift_bins < num_bins:
        shifted[..., shift_bins:, :] = cqt[..., : num_bins - shift_bins, :]
    elif shift_bins < 0 and abs(shift_bins) < num_bins:
        k = abs(shift_bins)
        shifted[..., : num_bins - k, :] = cqt[..., k:, :]
    return shifted


class UnifiedQBHAugmenter:
    """Single-step pitch-shift + piecewise tempo warp + reverb + harmonic noise."""

    def __init__(
        self,
        pitch_prob: float = 0.85,
        octave_prob: float = 0.20,
        focused_max_bins: int = 4,
        tempo_prob: float = 0.60,
        reverb_prob: float = 0.40,
        noise_prob: float = 0.35,
    ):
        self.pitch_prob = pitch_prob
        self.octave_prob = octave_prob
        self.focused_max_bins = focused_max_bins
        self.tempo_prob = tempo_prob
        self.reverb_prob = reverb_prob
        self.noise_prob = noise_prob

    def _pitch_shift(self, cqt: torch.Tensor) -> torch.Tensor:
        if random.random() > self.pitch_prob:
            return cqt
        if random.random() < self.octave_prob:
            shift = random.choice([-12, 12])
        else:
            shift = random.randint(-self.focused_max_bins, self.focused_max_bins)
        return apply_cqt_pitch_shift(cqt, shift)

    def _tempo_warp_and_mask(self, cqt: torch.Tensor) -> torch.Tensor:
        if random.random() > self.tempo_prob:
            return cqt
        scale = random.uniform(0.75, 1.30)
        orig_t = cqt.shape[-1]
        new_t = max(8, int(round(orig_t * scale)))
        warped = F.interpolate(cqt.unsqueeze(0), size=(cqt.shape[-2], new_t), mode="bilinear", align_corners=False)
        warped = F.interpolate(warped, size=(cqt.shape[-2], orig_t), mode="bilinear", align_corners=False).squeeze(0)
        return warped

    def _reverb(self, cqt: torch.Tensor) -> torch.Tensor:
        if random.random() > self.reverb_prob or cqt.shape[-1] <= 3:
            return cqt
        decay = random.uniform(0.25, 0.45)
        out = cqt.clone()
        out[..., 2:] = torch.maximum(out[..., 2:], cqt[..., :-2] + torch.log(torch.tensor(decay)))
        return out

    def _harmonic_noise(self, cqt: torch.Tensor) -> torch.Tensor:
        if random.random() > self.noise_prob:
            return cqt
        snr_noise = torch.randn_like(cqt) * random.uniform(0.03, 0.10)
        return cqt + snr_noise

    def __call__(self, cqt: torch.Tensor) -> torch.Tensor:
        x = self._tempo_warp_and_mask(cqt.clone())
        x = self._pitch_shift(x)
        x = self._reverb(x)
        x = self._harmonic_noise(x)
        return x
