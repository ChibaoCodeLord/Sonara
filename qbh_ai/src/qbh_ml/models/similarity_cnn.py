import torch
from torch import nn
from torch.nn import functional as F


class SimilarityCNN(nn.Module):
    """Score pairs of frozen Conformer sequences on their cosine similarity map."""

    def __init__(self):
        super().__init__()
        self.convolutions = nn.ModuleList([
            nn.Conv2d(1, 16, 3, padding=1),
            nn.Conv2d(16, 32, 3, padding=2, dilation=2),
            nn.Conv2d(32, 32, 3, padding=4, dilation=4),
        ])
        self.head = nn.Sequential(nn.Linear(64, 32), nn.ReLU(), nn.Linear(32, 1))

    def forward(self, query, reference, query_mask, reference_mask):
        valid = (query_mask[:, :, None] & reference_mask[:, None, :]).unsqueeze(1)
        similarity = F.normalize(query, dim=-1) @ F.normalize(reference, dim=-1).transpose(1, 2)
        features = similarity.unsqueeze(1).masked_fill(~valid, 0)
        for conv in self.convolutions:
            features = F.relu(conv(features)).masked_fill(~valid, 0)
        mean = features.sum(dim=(-2, -1)) / valid.sum(dim=(-2, -1)).clamp_min(1)
        maximum = features.amax(dim=(-2, -1))
        return self.head(torch.cat((maximum, mean), dim=1)).squeeze(1)


class ResidualBlock(nn.Module):
    def __init__(self, channels, dilation):
        super().__init__()
        self.conv1 = nn.Conv2d(channels, channels, 3, padding=dilation, dilation=dilation)
        self.conv2 = nn.Conv2d(channels, channels, 3, padding=1)

    def forward(self, x, valid):
        y = F.relu(self.conv1(x)).masked_fill(~valid, 0)
        y = self.conv2(y)
        return F.relu(x + y).masked_fill(~valid, 0)


class ResidualSimilarityCNN(nn.Module):
    """Residual CNN for the v6.2 cosine similarity map."""
    def __init__(self):
        super().__init__()
        self.stem = nn.Conv2d(1, 32, 3, padding=1)
        self.blocks = nn.ModuleList([ResidualBlock(32, 1), ResidualBlock(32, 2)])
        self.head = nn.Sequential(nn.Linear(64, 32), nn.ReLU(), nn.Linear(32, 1))

    def forward(self, query, reference, query_mask, reference_mask):
        valid = (query_mask[:, :, None] & reference_mask[:, None, :]).unsqueeze(1)
        cosine = F.normalize(query, dim=-1) @ F.normalize(reference, dim=-1).transpose(1, 2)
        x = cosine.unsqueeze(1).masked_fill(~valid, 0)
        x = F.relu(self.stem(x)).masked_fill(~valid, 0)
        for block in self.blocks:
            x = block(x, valid)
        average = x.sum((-2, -1)) / valid.sum((-2, -1)).clamp_min(1)
        maximum = x.amax((-2, -1))
        return self.head(torch.cat((maximum, average), dim=1)).squeeze(1)


class TwoChannelResidual(ResidualSimilarityCNN):
    def __init__(self):
        super().__init__()
        self.stem = nn.Conv2d(2, 32, 3, padding=1)

    def forward(self, query, reference, query_mask, reference_mask):
        valid = (query_mask[:, :, None] & reference_mask[:, None, :]).unsqueeze(1)
        q = F.normalize(query.unflatten(-1,(2,128)),dim=-1)
        r = F.normalize(reference.unflatten(-1,(2,128)),dim=-1)
        cosine = torch.einsum('btcd,bscd->bcts',q,r).masked_fill(~valid,0)
        x = F.relu(self.stem(cosine)).masked_fill(~valid,0)
        for block in self.blocks:
            x = block(x,valid)
        average = x.sum((-2,-1))/valid.sum((-2,-1)).clamp_min(1)
        return self.head(torch.cat((x.amax((-2,-1)),average),dim=1)).squeeze(1)
