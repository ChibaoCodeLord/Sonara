"""Opt-in query DSP. Reference audio and the checkpoint CQT contract stay unchanged."""
import bootstrap
import numpy as np
import librosa
from scipy.signal import butter, sosfiltfilt

SAMPLE_RATE = 16000
VERSION = 'query_dsp_v1'
DEFAULT_OPTIONS = {'trim_silence': False, 'bandpass': False, 'noise_reduction': 0.0}


def validate_options(options=None):
    if options is None:
        return dict(DEFAULT_OPTIONS)
    if not isinstance(options, dict) or set(options) - set(DEFAULT_OPTIONS):
        raise ValueError('Tùy chọn xử lý humming không hợp lệ')
    result = {**DEFAULT_OPTIONS, **options}
    if any(type(result[k]) is not bool for k in ('trim_silence', 'bandpass')):
        raise ValueError('trim_silence và bandpass phải là boolean')
    strength = result['noise_reduction']
    if type(strength) not in (int, float) or not np.isfinite(strength) or not 0 <= strength <= 1:
        raise ValueError('Mức giảm nhiễu phải nằm trong [0,1]')
    result['noise_reduction'] = float(strength)
    return result


def process_query(y, options=None):
    options = validate_options(options)
    y = np.asarray(y, dtype=np.float32)
    if y.ndim != 1 or len(y) < SAMPLE_RATE // 2 or not np.isfinite(y).all():
        raise ValueError('Waveform humming không hợp lệ')
    original_seconds = len(y) / SAMPLE_RATE
    result = y.copy()
    if options['bandpass']:
        result = sosfiltfilt(butter(4, [65, 3500], btype='bandpass', fs=SAMPLE_RATE,
                                   output='sos'), result).astype(np.float32)
    warnings = []
    strength = options['noise_reduction']
    if strength:
        # Estimate stationary noise from the quietest 15% of frames. Conservative
        # floor avoids removing an entire harmonic; no claim to separate background music.
        spectrum = librosa.stft(result, n_fft=1024, hop_length=256)
        power = np.abs(spectrum) ** 2
        energy = power.mean(axis=0)
        quiet = energy <= np.quantile(energy, .15)
        noise = np.median(power[:, quiet], axis=1, keepdims=True)
        gain = np.sqrt(np.clip(1 - strength * noise / np.maximum(power, 1e-12), .25, 1))
        result = librosa.istft(spectrum * gain, hop_length=256, length=len(result)).astype(np.float32)
        warnings.append('Giảm nhiễu phổ có thể làm mất họa âm; hãy nghe lại và so với bản gốc.')
    offset, end = 0, len(result)
    if options['trim_silence']:
        # Trim edges only, preserving rhythm and pauses inside the hummed phrase.
        _, interval = librosa.effects.trim(result, top_db=35, frame_length=512, hop_length=160)
        offset = max(0, int(interval[0]) - 2400)
        end = min(len(result), int(interval[1]) + 2400)
        result = result[offset:end]
    if len(result) < 3 * SAMPLE_RATE:
        raise ValueError('Sau xử lý còn dưới 3 giây. Hãy tắt cắt im lặng hoặc thu dài hơn.')
    peak = float(np.max(np.abs(result)))
    if peak <= 1e-6:
        raise ValueError('Không còn tín hiệu humming đủ rõ sau xử lý')
    if any(options.values()):
        result = result / peak * .999
    rms = librosa.feature.rms(y=result, frame_length=512, hop_length=160)[0]
    active_fraction = float(np.mean(rms > max(1e-5, float(rms.max()) * .05)))
    if active_fraction < .4:
        warnings.append('Nhiều đoạn có năng lượng thấp; thử chọn đoạn có giai điệu liên tục 8–15 giây.')
    return np.asarray(result, dtype=np.float32), {
        'version': VERSION, 'options': options, 'original_seconds': original_seconds,
        'processed_seconds': len(result) / SAMPLE_RATE,
        'trim_start_seconds': offset / SAMPLE_RATE,
        'trim_end_seconds': (len(y) - end) / SAMPLE_RATE,
        'active_fraction': active_fraction, 'warnings': warnings,
    }
