from io import BytesIO
import math
import zipfile
from uuid import uuid4

import numpy as np
import torch
from torch.nn import functional as F

from src.models.similarity_cnn import ResidualSimilarityCNN, SimilarityCNN, TwoChannelResidual


class NeuralReranker:
    def __init__(self, engine, archive_path, residual=False, training_snapshot=False, two_channel=False, experimental_v7=False):
        model_type = ResidualSimilarityCNN if residual else SimilarityCNN
        filename = 'qbh_residual_reranker_v1.pth' if residual else 'qbh_reranker_v1.pth'
        if training_snapshot:
            filename = 'last_training.pth'
        architecture = 'residual_similarity_cnn_v1' if residual else 'similarity_cnn_v1'
        if two_channel:
            model_type = TwoChannelResidual
            filename = 'last_training.pth' if training_snapshot else 'qbh_two_channel_reranker_v1.pth'
            architecture = 'two_channel_residual_similarity_cnn_v1'
        with zipfile.ZipFile(archive_path) as archive:
            names = [name for name in archive.namelist()
                     if name.rsplit('/', 1)[-1] == filename]
            if len(names) != 1:
                raise ValueError(f'CNN ZIP cần đúng một {filename}')
            weights = BytesIO(archive.read(names[0]))
        # Kaggle saved a NumPy float64 in validation metrics.
        scalar = np.core.multiarray.scalar if int(np.__version__.split('.')[0]) < 2 else np._core.multiarray.scalar
        safe_globals = [(scalar, 'numpy._core.multiarray.scalar'), np.dtype, type(np.dtype('float64'))]
        with torch.serialization.safe_globals(safe_globals):
            checkpoint = torch.load(weights, weights_only=True, map_location='cpu')
        if training_snapshot:
            epoch = checkpoint['epoch']
            if type(epoch) is not int or epoch < 1:
                raise ValueError('Checkpoint CNN chưa có epoch đã train')
            checkpoint = {**checkpoint['contract'], 'epoch':epoch,
                          'model_state_dict':checkpoint['model_state_dict']}
        encoder_matches = checkpoint['encoder_sha256'] == engine.checkpoint_hash
        if experimental_v7:
            encoder_matches = (engine.is_v7 and two_channel
                               and checkpoint['encoder_sha256'] == '16a1ee69113b68de14b5747924756bf486cd56b2c75a0327c677f5d074c508c8')
        if (checkpoint['architecture'] != architecture or checkpoint['smoke']
                or not encoder_matches
                or checkpoint['preprocessing'] != engine.preprocessing):
            raise ValueError('Checkpoint CNN không tương thích với encoder đang chọn')
        self.engine = engine
        self.model = model_type()
        self.model.load_state_dict(checkpoint['model_state_dict'], strict=True)
        self.model.to(engine.device).eval()
        self.hop = checkpoint['reference_hop_seconds']
        self.separation = checkpoint['window_separation_seconds']
        self.windows = checkpoint['reference_windows']
        self.epoch = checkpoint.get('epoch')
        self.mid_block = checkpoint['mid_block'] if two_channel else None
        if two_channel and (type(self.mid_block) is not int
                            or not 1 <= self.mid_block < len(engine.model._encoder.encoders)):
            raise ValueError('Block giữa của checkpoint CNN không hợp lệ')
        self.overlap_penalty = float(checkpoint.get('window_overlap_penalty',0.))
        if (not math.isfinite(self.overlap_penalty) or self.overlap_penalty < 0
                or not math.isfinite(self.hop) or not 0 < self.hop <= 10
                or type(self.windows) is not int or self.windows < 1):
            raise ValueError('Cấu hình cửa sổ CNN không hợp lệ')
        self.cache = engine.cache_dir.parent / 'cnn_frames'
        self.cache.mkdir(parents=True, exist_ok=True)

    @torch.inference_mode()
    def encode(self, audio, hop):
        size = 160000
        tail = max(0, len(audio) - size)
        starts = list(range(0, tail + 1, round(hop * 16000)))
        if starts[-1] != tail:
            starts.append(tail)
        tokens, pooled = [], []
        for offset in range(0, len(starts), 32):
            features = []
            for start in starts[offset:offset+32]:
                wave = audio[start:start+size]
                features.append(self.engine.cqt.extract(np.pad(wave, (0, size-len(wave)))))
            cqt = torch.stack(features)[:, 0].transpose(1, 2).to(self.engine.device)
            if self.mid_block is None:
                frames = self.engine.model.encode_frames(cqt)
                tokens.append(frames.cpu())
            else:
                captured = []
                block = self.engine.model._encoder.encoders[self.mid_block - 1]
                hook = block.register_forward_hook(
                    lambda module, inputs, output: captured.append(output[0]))
                try:
                    frames = self.engine.model.encode_frames(cqt)
                finally:
                    hook.remove()
                middle, = captured
                tokens.append(torch.cat((frames, middle), dim=-1).cpu())
            pooled.append(F.normalize(self.engine.model._pool_layer(frames), dim=-1).cpu())
        frames = torch.cat(tokens)
        valid_cqt = np.minimum(size, len(audio)-np.asarray(starts)) // 1920
        count = np.clip((valid_cqt-7)//4+1, 1, frames.shape[1])
        masks = torch.arange(frames.shape[1])[None, :] < torch.from_numpy(count)[:, None]
        return frames, masks, torch.cat(pooled), torch.tensor(starts) / 16000

    def cache_path(self, song):
        version = 'v1' if self.mid_block is None else f'v1-mid{self.mid_block}'
        return self.cache / f"{version}-{self.engine.checkpoint_hash}-{song['sha256']}-{self.hop}.pt"

    def reference(self, song):
        path = self.cache_path(song)
        if path.is_file():
            return torch.load(path, weights_only=True, map_location='cpu')
        print('CNN cache:', song['title'], flush=True)
        audio, _ = self.engine.load_wave(song['path'])
        features = self.encode(audio, self.hop)
        tmp = path.with_suffix(f'.{uuid4().hex}.tmp')
        try:
            torch.save(features, tmp)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
        return features

    def select_windows(self, similarities, starts, *, window_limit=None, overlap_penalty=0.):
        limit = self.windows if window_limit is None else window_limit
        if not overlap_penalty:
            chosen = []
            for index in torch.argsort(similarities, descending=True, stable=True).tolist():
                if all(abs(float(starts[index]-starts[other])) >= self.separation for other in chosen):
                    chosen.append(index)
                    if len(chosen) == limit:
                        break
            return chosen

        # Greedy selection penalizes the largest overlap with any chosen window.
        # Equal-length 10 s windows have IoU = intersection / (20 - intersection).
        scores = similarities.numpy()
        positions = starts.numpy()
        eligible = np.ones(len(positions), dtype=bool)
        overlap = np.zeros(len(positions), dtype=np.float32)
        chosen = []
        while len(chosen) < limit and eligible.any():
            adjusted = np.where(eligible, scores - overlap_penalty * overlap, -np.inf)
            index = int(adjusted.argmax())
            chosen.append(index)
            distance = np.abs(positions - positions[index])
            eligible &= (distance >= self.separation)
            eligible[index] = False
            intersection = np.maximum(0., 10. - distance)
            overlap = np.maximum(overlap, intersection / (20. - intersection))
        return chosen

    @torch.inference_mode()
    def score(self, query, reference, *, window_limit=None, overlap_penalty=0.):
        frames, masks, pooled, starts = reference
        q, qmask, embeddings, qstarts = query
        similarities = (embeddings @ pooled.T).amax(0)
        chosen = self.select_windows(similarities, starts,
                                     window_limit=window_limit, overlap_penalty=overlap_penalty)
        pairs = [(ref, qi) for ref in chosen for qi in range(len(q))]
        outputs = []
        for offset in range(0, len(pairs), 64):
            refs, queries = zip(*pairs[offset:offset+64])
            device = self.engine.device
            outputs.append(self.model(q[list(queries)].to(device), frames[list(refs)].to(device),
                                      qmask[list(queries)].to(device), masks[list(refs)].to(device)).cpu())
        scores = torch.cat(outputs)
        index = int(scores.argmax())
        ref, qi = pairs[index]
        return float(scores[index]), float(starts[ref]), float(qstarts[qi])
