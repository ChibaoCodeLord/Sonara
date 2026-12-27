"""Audio preprocessing, CQT feature extraction, and data augmentation."""

from .augment import UnifiedQBHAugmenter, apply_cqt_pitch_shift
from .cqt import AudioPreprocessor, CQTExtractor
from .query_dsp import process_query, validate_options

__all__ = [
    "AudioPreprocessor",
    "CQTExtractor",
    "UnifiedQBHAugmenter",
    "apply_cqt_pitch_shift",
    "process_query",
    "validate_options",
]
