import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np
from src.retrieval import engine
import torch
from src.audio.melody import F0ContourCache, extract_yin_f0
from src.retrieval.scalable_index import score_v8_pair_fast, score_v8_pair_torch, score_v8_batch_torch


class MelodyRegressionTest(unittest.TestCase):
    def test_pitch_on_sustained_notes_and_silence(self):
        t = np.arange(16000, dtype=np.float32) / 16000
        for device in ['cpu'] + (['cuda'] if torch.cuda.is_available() else []):
            for hz in (100, 160, 200, 220, 320, 400, 440):
                for harmonic in (0., .25):
                    y = .4*np.sin(2*np.pi*hz*t) + harmonic*np.sin(4*np.pi*hz*t)
                    midi, voiced = extract_yin_f0(y, device=device)
                    self.assertTrue(voiced.all())
                    self.assertAlmostEqual(float(np.median(midi)), 69 + 12*np.log2(hz/440), delta=.1)
            self.assertFalse(extract_yin_f0(np.zeros_like(t), device=device)[1].any())

    def test_source_specific_contours_survive_cache_reload(self):
        with TemporaryDirectory() as folder:
            cache = F0ContourCache(folder)
            t = np.arange(16000, dtype=np.float32)/16000
            for source, hz in [('mix', 100), ('stem1', 200), ('stem2', 400)]:
                cache.get(source, lambda: .4*np.sin(2*np.pi*hz*t))
            restored = F0ContourCache(folder)
            for source, hz in [('mix', 100), ('stem1', 200), ('stem2', 400)]:
                midi, voiced = restored.get(source)
                self.assertAlmostEqual(float(np.median(midi[voiced])), 69 + 12*np.log2(hz/440), delta=.1)

    def test_only_indexed_vocal_uses_stem_cache_key(self):
        with TemporaryDirectory() as folder:
            model = object.__new__(engine.DemoEngine)
            model.stem_root = Path(folder)
            model.device = 'cpu'
            model.f0_cache = Mock()
            model.f0_cache.get.side_effect = lambda key, load, device: (key, load())
            model.load_wave = lambda path: (path, 0)
            song = dict(sha256='mix', path=Path('mix.mp3'))
            stem = model.stem_root / 'mix' / 'vocals.wav'
            stem.parent.mkdir()
            stem.touch()
            self.assertEqual(model._reference_f0(song), ('mix', song['path']))
            for verified in ('first-stem', 'replacement-stem'):
                song['vocal_sha256'] = verified
                self.assertEqual(model._reference_f0(song), (verified, stem))
            stem.unlink()
            self.assertEqual(model._reference_f0(song), ('mix', song['path']))

    def test_diagonal_cannot_cross_a_chunk_boundary(self):
        # Four perfect matches straddle frame 8. The valid weaker match
        # starts at frame 10, i.e. 2 frames into the second chunk.
        q = np.eye(4, dtype=np.float32)
        ref = np.zeros((16, 4), dtype=np.float32)
        ref[6:10] = q
        ref[10:14] = .9*q
        qg, rg = q[:1], q[:2]
        args = dict(lengths=(4,), local_frames=8)
        cpu = score_v8_pair_fast(qg, q, rg, ref, [0., 3.], 13., **args)
        self.assertAlmostEqual(cpu[1], .9, places=5)
        self.assertAlmostEqual(cpu[5], 5.5)
        for device in ['cpu'] + (['cuda'] if torch.cuda.is_available() else []):
            a,b,c,d = [torch.tensor(x, device=device) for x in (qg,q,rg,ref)]
            single = score_v8_pair_torch(a,b,c,d,[0.,3.],13.,**args)
            batch = score_v8_batch_torch(a,b,[(c,d,[0.,3.],13.)],**args)[0]
            for result in (single, batch):
                np.testing.assert_allclose(result, cpu, atol=.002)


class V8ShortlistTest(unittest.TestCase):
    def test_only_candidates_with_stage_two_scores_reach_results(self):
        model = object.__new__(engine.DemoEngine)
        vector = np.ones((1, 2), dtype=np.float32)
        model.songs = {
            name: dict(song_id=name, title=name, path=Path(name), starts=[0.0],
                       duration=10.0, embeddings=vector)
            for name in ('missing-local', 'aligned', 'outside')
        }
        model.songs['aligned']['local_embeddings'] = vector
        model.is_v8 = True
        model.search_mode = 'v8_sota'
        model.test_pitch_shifts = (0,)
        model.extract_v8 = Mock(return_value=({0: (vector, vector)}, [0.0]))
        model.v8_index = Mock(song_count=3)
        model.v8_index.stage1_candidates_multi_shift.return_value = [
            ('missing-local', .99, 0, 0, 0), ('aligned', .95, 0, 0, 0),
            ('outside', .90, 0, 0, 0),
        ]
        model.v8_index.load_local_memmap.return_value = None
        model.v8_index.hub_bias.return_value = 0
        model.v8_vocal_index = None
        model.device = SimpleNamespace(type='cpu')
        model.shingle_lengths = (8, 16)
        model.local_frames = 41
        model.local_reduction = 'q85'
        model.embedding_scorer = None
        model.info = {}
        model.corpus_source = 'demo_library'
        with patch.object(engine, 'score_v8_pair_fast', return_value=(.2, .2, .2, .2, .2, 0., 0)), \
             patch.object(engine, 'extract_yin_f0', return_value=(vector, np.zeros(1))):
            result = model.search_wave(vector, 10., cascade_k=2)
            self.assertEqual([r['song_id'] for r in result['results']], ['aligned'])
            self.assertEqual(result['library_size'], 3)
            self.assertEqual(result['results'][0]['first_stage_rank'], 2)
            self.assertEqual(result['results'][0]['pre_f0_rank'], 1)
            self.assertEqual([item['song_id'] for item in result['coarse_top20']],
                             ['missing-local', 'aligned', 'outside'])
            self.assertEqual(model.search_wave(vector, 10., cascade_k=1)['results'], [])

    def test_stage3_f0_reranks_top20_and_asymmetric_blend_protects_strong_branch(self):
        model = object.__new__(engine.DemoEngine)
        vector = np.ones((1, 2), dtype=np.float32)
        songs = {}
        coarse_list = []
        for idx in range(16):
            sid = f'song-{idx:02d}'
            songs[sid] = dict(
                song_id=sid, title=sid, path=Path(sid), starts=[0.0],
                duration=10.0, embeddings=vector, local_embeddings=vector,
                vocal_embeddings=vector, vocal_local_embeddings=vector, vocal_starts=[0.0],
            )
            coarse_list.append((sid, 0.9 - idx * 0.01, 0, 0, 0))
        model.songs = songs
        model.is_v8 = True
        model.search_mode = 'v8_sota'
        model.test_pitch_shifts = (0,)
        model.extract_v8 = Mock(return_value=({0: (vector, vector)}, [0.0]))
        model.v8_index = Mock(song_count=16)
        model.v8_index.stage1_candidates_multi_shift.return_value = coarse_list
        model.v8_index.load_local_memmap.return_value = None
        model.v8_index.hub_bias.return_value = 0
        model.v8_vocal_index = Mock(song_count=16)
        model.v8_vocal_index.stage1_candidates_multi_shift.return_value = coarse_list
        model.v8_vocal_index.load_local_memmap.return_value = None
        model.v8_vocal_index.hub_bias.return_value = 0
        model.device = SimpleNamespace(type='cpu')
        model.shingle_lengths = (8, 16)
        model.local_frames = 41
        model.local_reduction = 'q85'
        model.embedding_scorer = None
        model.info = {}
        model.corpus_source = 'demo_library'
        model._reference_f0 = Mock(return_value=(np.array([60.0]), np.array([True])))

        def fake_pair(q_g, q_l, g_emb, ref_arr, starts_arr, *args, **kwargs):
            # Distinguish mix (starts_arr is songs['song-..']['starts']) vs vocal:
            # All equal scores except slight descending tie-break so rank 14 is inside [10..20].
            return (0.50, 0.50, 0.50, 0.50, 0.50, 0.0, 0)

        call_idx = {'n': 0}
        def fake_f0_sdtw(*args, **kwargs):
            # Give rank #15 (15th item in results[:20]) a perfect F0 contour score.
            idx = call_idx['n']
            call_idx['n'] += 1
            return 1.0 if idx == 14 else 0.0

        with patch.object(engine, 'score_v8_pair_fast', side_effect=fake_pair), \
             patch.object(engine, 'extract_yin_f0', return_value=(np.array([60.0]), np.array([True]))), \
             patch.object(engine, 'score_f0_contour_sdtw', side_effect=fake_f0_sdtw):
            res = model.search_wave(vector, 10., cascade_k=16)['results']
            self.assertEqual(call_idx['n'], 16)
            self.assertEqual(res[0]['song_id'], 'song-14')

    def test_margin_gated_f0_protects_confident_stage2_top1(self):
        model = object.__new__(engine.DemoEngine)
        vector = np.ones((1, 2), dtype=np.float32)
        songs = {
            sid: dict(song_id=sid, title=sid, path=Path(sid), starts=[0.0],
                      duration=10.0, embeddings=vector, local_embeddings=vector)
            for sid in ('song-a', 'song-b')
        }
        model.songs = songs
        model.is_v8 = True
        model.search_mode = 'v8_sota'
        model.test_pitch_shifts = (0,)
        model.extract_v8 = Mock(return_value=({0: (vector, vector)}, [0.0]))
        model.v8_index = Mock(song_count=2)
        model.v8_index.stage1_candidates_multi_shift.return_value = [
            ('song-a', 0.9, 0, 0, 0), ('song-b', 0.8, 0, 0, 0),
        ]
        model.v8_index.load_local_memmap.return_value = None
        model.v8_index.hub_bias.return_value = 0
        model.v8_vocal_index = None
        model.device = SimpleNamespace(type='cpu')
        model.shingle_lengths = (8, 16)
        model.local_frames = 41
        model.local_reduction = 'q85'
        model.embedding_scorer = None
        model.info = {}
        model.corpus_source = 'demo_library'
        model._reference_f0 = Mock(return_value=(np.array([60.0]), np.array([True])))

        # Stage 2 song-a leads song-b by margin 0.04 (>= 0.04 -> F0 weight attenuated to 0.03,
        # so max F0 diff 0.03*0.45=0.0135 cannot overturn a 0.04 lead).
        pair_scores = iter([(0.80, 0.80, 0.80, 0.80, 0.80, 0.0, 0),
                            (0.76, 0.76, 0.76, 0.76, 0.76, 0.0, 0)])
        f0_scores = iter([0.0, 1.0])
        with patch.object(engine, 'score_v8_pair_fast', side_effect=lambda *a, **kw: next(pair_scores)), \
             patch.object(engine, 'extract_yin_f0', return_value=(np.array([60.0]), np.array([True]))), \
             patch.object(engine, 'score_f0_contour_sdtw', side_effect=lambda *a, **kw: next(f0_scores)):
            res = model.search_wave(vector, 10., cascade_k=2)['results']
            self.assertEqual(res[0]['song_id'], 'song-a')
