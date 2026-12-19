"""Local, explicit corrections; bounded in-memory search context, no online training."""
from collections import OrderedDict
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
import hashlib
import json
import time
import uuid

import numpy as np
import soundfile as sf


class FeedbackStore:
    def __init__(self, directory, max_entries=4, ttl_seconds=1800):
        self.directory = Path(directory)
        self.max_entries = max_entries
        self.ttl_seconds = ttl_seconds
        self.pending = OrderedDict()

    def _prune(self):
        now = time.monotonic()
        for key in list(self.pending):
            if now - self.pending[key]['created'] > self.ttl_seconds:
                del self.pending[key]

    def remember(self, original, processed, result, songs, model):
        self._prune()
        search_id = uuid.uuid4().hex
        self.pending[search_id] = {
            'created': time.monotonic(), 'original': original.copy(), 'processed': processed.copy(),
            'result': result, 'songs': songs, 'model': model,
        }
        while len(self.pending) > self.max_entries:
            self.pending.popitem(last=False)
        return search_id

    def get(self, search_id):
        self._prune()
        if not isinstance(search_id, str) or search_id not in self.pending:
            raise ValueError('Lượt tìm đã hết hạn hoặc server đã khởi động lại. Hãy tìm lại trước khi lưu nhãn.')
        return self.pending[search_id]

    def preview(self, search_id):
        item = self.get(search_id)
        stream = BytesIO()
        sf.write(stream, item['processed'], 16000, format='WAV', subtype='PCM_16')
        return stream.getvalue()

    def save(self, payload):
        if not isinstance(payload, dict) or set(payload) - {
            'search_id', 'correct_song_id', 'confirm_others_wrong', 'speaker', 'split', 'note'
        }:
            raise ValueError('Phản hồi không hợp lệ')
        item = self.get(payload.get('search_id'))
        correct = payload.get('correct_song_id')
        songs = {s['song_id']: s for s in item['songs']}
        if not isinstance(correct, str) or correct not in songs:
            raise ValueError('Chọn bài đúng trong thư viện của lượt tìm này')
        confirm = payload.get('confirm_others_wrong', False)
        if type(confirm) is not bool:
            raise ValueError('Xác nhận bài sai phải là boolean')
        speaker, split, note = payload.get('speaker', ''), payload.get('split', 'train'), payload.get('note', '')
        if not isinstance(speaker, str) or len(speaker) > 80 or not isinstance(note, str) or len(note) > 1000:
            raise ValueError('Tên người thu tối đa 80 ký tự; ghi chú tối đa 1000 ký tự')
        if split not in ('train', 'holdout'):
            raise ValueError('split phải là train hoặc holdout')
        result = item['result']
        if result['query_kind'] != 'uploaded_humming':
            raise ValueError('Kiểm tra MP3 gốc không dùng làm nhãn humming')
        displayed = result['results'][:5]
        negatives = [r['song_id'] for r in displayed if r['song_id'] != correct] if confirm else []
        query_sha = hashlib.sha256(item['original'].astype('<f4').tobytes()).hexdigest()
        search_id = payload['search_id']  # Only server-issued IDs can reach this point.
        directory = self.directory / search_id
        directory.mkdir(parents=True, exist_ok=True)
        # Float WAV preserves the exact decoded, mono/normalized 16 kHz query for replay.
        for name, samples in [('original.wav', item['original']), ('processed.wav', item['processed'])]:
            temp = directory / (name + '.tmp')
            sf.write(temp, samples, 16000, format='WAV', subtype='FLOAT')
            temp.replace(directory / name)
        record = {
            'schema_version': 1, 'search_id': search_id,
            'updated_utc': datetime.now(timezone.utc).isoformat(),
            'query_sha256': query_sha, 'speaker': speaker.strip(), 'split': split,
            'note': note.strip(), 'correct_song_id': correct, 'correct_song': songs[correct],
            'confirmed_negative_song_ids': negatives,
            'negative_songs': [songs[sid] for sid in negatives],
            'other_results_confirmed_wrong': confirm, 'original_audio': 'original.wav',
            'processed_audio': 'processed.wav', 'audio_encoding': 'decoded_mono_normalized_16000_float32',
            'model': item['model'], 'gallery': item['songs'], 'search': result,
            'training_applied': False,
        }
        temp = directory / 'record.json.tmp'
        temp.write_text(json.dumps(record, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
        temp.replace(directory / 'record.json')
        return {'ok': True, 'feedback_id': search_id, 'negative_count': len(negatives),
                'training_applied': False, 'saved_to': str(directory.resolve())}
