"""Opt-in query DSP. Reference audio and the checkpoint CQT contract stay unchanged."""
from src.config import paths as _paths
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
    applied_filters = []
    if options['bandpass']:
        result = sosfiltfilt(butter(4, [65, 3500], btype='bandpass', fs=SAMPLE_RATE,
                                   output='sos'), result).astype(np.float32)
        applied_filters.append('Bandpass 65–3500 Hz')
    warnings = []
    strength = options['noise_reduction']
    noise_reduction_db = 0.0
    if strength:
        # Adaptive spectral subtraction: preserve vocal harmonics on clean recordings (SNR >= 28 dB).
        spectrum = librosa.stft(result, n_fft=1024, hop_length=256)
        power = np.abs(spectrum) ** 2
        energy = power.mean(axis=0)
        quiet = energy <= np.quantile(energy, .15)
        quiet_before = float(np.mean(energy[quiet])) if np.any(quiet) else 0.0
        speech_ref = float(np.quantile(energy, .90)) if len(energy) else 0.0
        snr_db = 10.0 * float(np.log10(max(speech_ref, 1e-12) / max(quiet_before, 1e-12))) if quiet_before > 1e-12 else 60.0
        if snr_db >= 28.0:
            eff_strength = 0.0
        elif snr_db >= 22.0:
            eff_strength = strength * ((28.0 - snr_db) / 6.0)
        else:
            eff_strength = strength

        if eff_strength > 0.02:
            noise = np.median(power[:, quiet], axis=1, keepdims=True)
            floor_amp = 0.25 if eff_strength <= 0.5 else max(0.12, 0.25 - 0.30 * (eff_strength - 0.5))
            gain = np.sqrt(np.clip(1 - eff_strength * noise / np.maximum(power, 1e-12), floor_amp ** 2, 1))
            denoised_spec = spectrum * gain
            if quiet_before > 1e-12:
                quiet_after = float(np.mean((np.abs(denoised_spec[:, quiet]) ** 2).mean(axis=0)))
                noise_reduction_db = round(max(0.0, 10.0 * float(np.log10(quiet_before / max(quiet_after, 1e-12)))), 2)
            result = librosa.istft(denoised_spec, hop_length=256, length=len(result)).astype(np.float32)
            applied_filters.append(f'Giảm nhiễu nền thích ứng ({eff_strength:.2g}, -{noise_reduction_db:.1f} dB)')
            if eff_strength > 0.5:
                warnings.append('Giảm nhiễu phổ mức cao có thể làm mảnh họa âm; hãy nghe lại so với bản gốc.')
        else:
            applied_filters.append(f'Giảm nhiễu nền: tự bỏ qua (bản thu sạch, SNR ~{snr_db:.0f} dB)')
    offset, end = 0, len(result)
    if options['trim_silence']:
        # Trim edges only, preserving rhythm and pauses inside the hummed phrase.
        _, interval = librosa.effects.trim(result, top_db=35, frame_length=512, hop_length=160)
        cand_offset = max(0, int(interval[0]) - 2400)
        cand_end = min(len(result), int(interval[1]) + 2400)
        # Click guard: if an edge mouse-click prevented trim_silence from cutting >=0.4s dead air on either side.
        if cand_offset == 0 or cand_end == len(result):
            rms_frames = librosa.feature.rms(y=result, frame_length=512, hop_length=160)[0]
            if len(rms_frames) > 20 and float(np.max(rms_frames)) > 1e-6:
                ref_p98 = max(float(np.percentile(rms_frames, 98)), 1e-6)
                active_fr = rms_frames >= ref_p98 * (10 ** (-35.0 / 20.0))
                padded = np.concatenate([[False], active_fr, [False]])
                starts = np.flatnonzero(padded[1:] & ~padded[:-1])
                ends = np.flatnonzero(~padded[1:] & padded[:-1])
                valid_runs = [(s, e) for s, e in zip(starts, ends) if (e - s) >= 8]
                if valid_runs:
                    c_off = max(0, valid_runs[0][0] * 160 - 2400) if cand_offset == 0 else cand_offset
                    c_end = min(len(result), valid_runs[-1][1] * 160 + 2400) if cand_end == len(result) else cand_end
                    if (c_end - c_off) >= 3 * SAMPLE_RATE:
                        if cand_offset == 0 and c_off >= int(0.4 * SAMPLE_RATE):
                            cand_offset = c_off
                        if cand_end == len(result) and (len(result) - c_end) >= int(0.4 * SAMPLE_RATE):
                            cand_end = c_end
        offset, end = cand_offset, cand_end
        result = result[offset:end]
        applied_filters.append('Cắt im lặng 2 đầu')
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
        'version': VERSION, 'options': options, 'original_seconds': round(original_seconds, 3),
        'processed_seconds': round(len(result) / SAMPLE_RATE, 3),
        'trim_start_seconds': round(offset / SAMPLE_RATE, 3),
        'trim_end_seconds': round((len(y) - end) / SAMPLE_RATE, 3),
        'noise_reduction_db': noise_reduction_db,
        'applied_filters': applied_filters,
        'active_fraction': round(active_fraction, 3), 'warnings': warnings,
    }
