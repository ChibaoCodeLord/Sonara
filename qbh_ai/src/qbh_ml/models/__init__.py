"""Model architectures: Conformer backbone, QBH V7 network, and EMA wrapper."""

from .conformer import AttentiveStatisticsPooling, ConformerEncoder
from .qbh_net import (
    GradientReversalLayer,
    LocalAlignmentClassifier,
    LocalDomainClassifier,
    ModelEMA,
    QBHModel,
    SubCenterArcFaceHead,
)
from .similarity_cnn import ResidualSimilarityCNN, SimilarityCNN, TwoChannelResidual

__all__ = [
    "AttentiveStatisticsPooling",
    "ConformerEncoder",
    "GradientReversalLayer",
    "LocalAlignmentClassifier",
    "LocalDomainClassifier",
    "ModelEMA",
    "QBHModel",
    "ResidualSimilarityCNN",
    "SimilarityCNN",
    "SubCenterArcFaceHead",
    "TwoChannelResidual",
]
