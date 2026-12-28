"""Clean Conformer encoder + Attentive Statistics Pooling backbone."""

import torch
import torch.nn as nn
import torch.nn.functional as F


class Conv2dSubsampling2(nn.Module):
    """2x time & 4x frequency subsampling: [B, 83, 96] -> [B, 41, attention_dim]."""

    def __init__(self, in_dim: int, out_dim: int, dropout: float = 0.1):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(1, out_dim, kernel_size=3, stride=2),
            nn.ReLU(),
            nn.Conv2d(out_dim, out_dim, kernel_size=3, stride=(1, 2), padding=(1, 0)),
            nn.ReLU(),
        )
        feat_out = (((in_dim - 1) // 2) - 1) // 2
        self.out = nn.Sequential(
            nn.Linear(out_dim * feat_out, out_dim),
            nn.Dropout(dropout),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, T, F]
        b = x.size(0)
        h = self.conv(x.unsqueeze(1))  # [B, C, T', F']
        h = h.transpose(1, 2).contiguous().view(b, h.size(2), -1)
        return self.out(h)


class Conv2dSubsampling4(nn.Module):
    """4x time & frequency subsampling: [B, 83, 96] -> [B, 20, attention_dim]."""

    def __init__(self, in_dim: int, out_dim: int, dropout: float = 0.1):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(1, out_dim, kernel_size=3, stride=2),
            nn.ReLU(),
            nn.Conv2d(out_dim, out_dim, kernel_size=3, stride=2),
            nn.ReLU(),
        )
        feat_out = (((in_dim - 1) // 2) - 1) // 2
        self.out = nn.Sequential(
            nn.Linear(out_dim * feat_out, out_dim),
            nn.Dropout(dropout),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, T, F]
        b = x.size(0)
        h = self.conv(x.unsqueeze(1))  # [B, C, T', F']
        h = h.transpose(1, 2).contiguous().view(b, h.size(2), -1)
        return self.out(h)


class ConformerBlock(nn.Module):
    """Macaron-style Conformer block (FFN -> MHSA -> Depthwise Conv -> FFN)."""

    def __init__(self, dim: int = 256, num_heads: int = 4, kernel_size: int = 15, dropout: float = 0.1):
        super().__init__()
        self.ff1_norm = nn.LayerNorm(dim)
        self.ff1 = nn.Sequential(
            nn.Linear(dim, dim * 4),
            nn.SiLU(),
            nn.Dropout(dropout),
            nn.Linear(dim * 4, dim),
            nn.Dropout(dropout),
        )
        self.attn_norm = nn.LayerNorm(dim)
        self.attn = nn.MultiheadAttention(dim, num_heads, dropout=dropout, batch_first=True)
        self.attn_drop = nn.Dropout(dropout)

        self.conv_norm = nn.LayerNorm(dim)
        self.conv_pw1 = nn.Conv1d(dim, dim * 2, kernel_size=1)
        self.conv_dw = nn.Conv1d(
            dim, dim, kernel_size=kernel_size, padding=kernel_size // 2, groups=dim
        )
        self.conv_bn = nn.BatchNorm1d(dim)
        self.conv_pw2 = nn.Conv1d(dim, dim, kernel_size=1)
        self.conv_drop = nn.Dropout(dropout)

        self.ff2_norm = nn.LayerNorm(dim)
        self.ff2 = nn.Sequential(
            nn.Linear(dim, dim * 4),
            nn.SiLU(),
            nn.Dropout(dropout),
            nn.Linear(dim * 4, dim),
            nn.Dropout(dropout),
        )
        self.final_norm = nn.LayerNorm(dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.ff1_norm(x)
        x = x + 0.5 * self.ff1(h)

        h = self.attn_norm(x)
        attn_out, _ = self.attn(h, h, h, need_weights=False)
        x = x + self.attn_drop(attn_out)

        h = self.conv_norm(x).transpose(1, 2)
        h = F.glu(self.conv_pw1(h), dim=1)
        h = F.silu(self.conv_bn(self.conv_dw(h)))
        h = self.conv_drop(self.conv_pw2(h)).transpose(1, 2)
        x = x + h

        h = self.ff2_norm(x)
        x = x + 0.5 * self.ff2(h)
        return self.final_norm(x)


class ConformerEncoder(nn.Module):
    """6-block Conformer encoder producing frame-level features [B, T_enc, output_dim]."""

    def __init__(
        self,
        input_dim: int = 96,
        attention_dim: int = 256,
        output_dim: int = 128,
        num_blocks: int = 6,
        num_heads: int = 4,
        dropout: float = 0.1,
        input_layer: str = "conv2d",
    ):
        super().__init__()
        if input_layer == "conv2d2":
            self.embed = Conv2dSubsampling2(input_dim, attention_dim, dropout=dropout)
        elif input_layer in ("conv2d", "conv2d4"):
            self.embed = Conv2dSubsampling4(input_dim, attention_dim, dropout=dropout)
        else:
            raise ValueError(f"Unsupported input_layer: {input_layer}")
        self.encoders = nn.ModuleList(
            [ConformerBlock(attention_dim, num_heads=num_heads, dropout=dropout) for _ in range(num_blocks)]
        )
        self.out_proj = nn.Linear(attention_dim, output_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.embed(x)
        for block in self.encoders:
            h = block(h)
        return self.out_proj(h)


class AttentiveStatisticsPooling(nn.Module):
    """Pool frame sequence [B, T, D] -> global vector [B, D]."""

    def __init__(self, channels: int = 128, attention_channels: int = 128):
        super().__init__()
        self.attn = nn.Sequential(
            nn.Conv1d(channels, attention_channels, kernel_size=1),
            nn.Tanh(),
            nn.Conv1d(attention_channels, channels, kernel_size=1),
        )
        self.proj = nn.Linear(channels * 2, channels)
        self.bn = nn.BatchNorm1d(channels)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, T, D]
        xt = x.transpose(1, 2)  # [B, D, T]
        w = F.softmax(self.attn(xt), dim=-1)
        mean = torch.sum(xt * w, dim=-1)
        var = torch.sum((xt - mean.unsqueeze(-1)) ** 2 * w, dim=-1).clamp_min(1e-8)
        std = torch.sqrt(var)
        stats = torch.cat([mean, std], dim=-1)
        return self.bn(self.proj(stats))
