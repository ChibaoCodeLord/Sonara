import test from 'node:test';
import assert from 'node:assert/strict';
import { ENV } from '../src/config/env.js';
import { queryHumEngine, resolveHumRanking } from '../src/services/hum/hum.service.js';

const checkpoint = 'fixture.pth';
const corpus = 'demo_library';
const options = { trim_silence: true, bandpass: true, noise_reduction: 0.4 };

test('a demo shortlist can contain candidates without a recognized song', async () => {
  const threshold = ENV.HUM_MATCH_MIN_SCORE;
  const resolve = (score) =>
    resolveHumRanking({
      corpus_source: corpus,
      results: [{ song_id: 'demo', title: 'Fixture', rank_score: score, confidence_score: 0.99 }],
    });
  if (threshold > 0.01) assert.equal((await resolve(threshold - 0.01)).best, null);
  const hit = await resolve(1);
  assert.equal(hit.best.id, 'demo');
  assert.equal(hit.sources[0].song_id, 'demo');
  assert.equal((await resolveHumRanking({ results: [] })).best, null);
});

test('both callers retry trimming errors with the same model, corpus and input', async () => {
  const requests = [];
  const audio = Buffer.from([42]);
  const fetchEngine = async (_path, request) => {
    requests.push(request);
    return requests.length === 1
      ? { ok: false, status: 400 }
      : { ok: true, data: { checkpoint, corpus_source: corpus } };
  };
  assert.ok((await queryHumEngine(audio, 'v8_sota', 200, options, checkpoint, corpus, fetchEngine)).ok);
  assert.equal(requests.length, 2);
  for (const [i, req] of requests.entries()) {
    assert.equal(req.body, audio);
    assert.equal(req.headers['X-Expected-Checkpoint'], checkpoint);
    assert.equal(req.headers['X-Expected-Corpus'], corpus);
    assert.deepEqual(JSON.parse(req.headers['X-Query-Options']), { ...options, trim_silence: i === 0 });
  }
});

test('a successful HTTP response from the wrong model is rejected', async () => {
  const wrongModel = async () => ({ ok: true, data: { checkpoint: 'other', corpus_source: corpus } });
  await assert.rejects(
    queryHumEngine(Buffer.alloc(1), 'v8_sota', 200, options, checkpoint, corpus, wrongModel),
    (error) => error.statusCode === 409,
  );
});
