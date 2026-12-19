import { useState, useEffect, useRef, useCallback } from 'react';

function encodeWavBlob(frames, sampleRate) {
  const totalSamples = frames.reduce((acc, frame) => acc + frame.length, 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);
  let offset = 44;
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i++) {
      const s = Math.max(-1, Math.min(1, frame[i]));
      view.setInt16(offset, s < 0 ? s * 32768 : s * 32767, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function useMicrophoneVisualizer(isRecording, barsCount = 19, retryTrigger = 0) {
  const [frequencies, setFrequencies] = useState(() => Array(barsCount).fill(14));
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [isTooQuiet, setIsTooQuiet] = useState(false);
  const [isLiveMic, setIsLiveMic] = useState(false);
  const [micError, setMicError] = useState(null);
  const [hasSignal, setHasSignal] = useState(false);
  const animFrameRef = useRef(null);
  const audioContextRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const workletNodeRef = useRef(null);
  const workletFramesRef = useRef([]);
  const sampleRateRef = useRef(16000);
  const chunksRef = useRef([]);
  const quietFramesRef = useRef(0);

  const stopRecordingBlob = useCallback(() => {
    return new Promise(resolve => {
      if (workletNodeRef.current) {
        try {
          workletNodeRef.current.port.onmessage = null;
          workletNodeRef.current.disconnect();
        } catch {}
        workletNodeRef.current = null;
      }
      if (workletFramesRef.current.length > 0) {
        const frames = workletFramesRef.current;
        workletFramesRef.current = [];
        resolve(encodeWavBlob(frames, sampleRateRef.current || 16000));
        return;
      }
      const rec = mediaRecorderRef.current;
      if (!rec || rec.state === 'inactive') {
        resolve(chunksRef.current.length ? new Blob(chunksRef.current, { type: 'audio/webm' }) : null);
        return;
      }
      rec.onstop = () => {
        const blob = chunksRef.current.length ? new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }) : null;
        resolve(blob);
      };
      try { rec.stop(); } catch { resolve(null); }
    });
  }, []);

  useEffect(() => {
    if (!isRecording) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (workletNodeRef.current) {
        try {
          workletNodeRef.current.port.onmessage = null;
          workletNodeRef.current.disconnect();
        } catch {}
        workletNodeRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
        mediaStreamRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      setVolumeLevel(0);
      setIsTooQuiet(false);
      quietFramesRef.current = 0;
      return;
    }

    let isMounted = true;
    chunksRef.current = [];
    workletFramesRef.current = [];

    async function setupMic() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Web Audio getUserMedia not supported');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
        });
        if (!isMounted) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        mediaStreamRef.current = stream;

        const AudioContext = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        audioContextRef.current = audioCtx;
        sampleRateRef.current = audioCtx.sampleRate || 16000;
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;

        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        let usingWorklet = false;
        if (audioCtx.audioWorklet) {
          try {
            await audioCtx.audioWorklet.addModule('/recorder-worklet.js');
            if (!isMounted) return;
            const node = new AudioWorkletNode(audioCtx, 'sonara-recorder');
            const mute = audioCtx.createGain();
            mute.gain.value = 0;
            node.port.onmessage = e => {
              if (e.data) workletFramesRef.current.push(new Float32Array(e.data));
            };
            source.connect(node);
            node.connect(mute);
            mute.connect(audioCtx.destination);
            workletNodeRef.current = node;
            usingWorklet = true;
          } catch {
            usingWorklet = false;
          }
        }

        if (!usingWorklet && typeof MediaRecorder !== 'undefined') {
          try {
            const recorder = new MediaRecorder(stream);
            mediaRecorderRef.current = recorder;
            recorder.ondataavailable = e => {
              if (e.data?.size > 0) chunksRef.current.push(e.data);
            };
            recorder.start(250);
          } catch {}
        }

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        setIsLiveMic(true);
        setMicError(null);
        setHasSignal(false);

        const updateFreq = () => {
          if (!isMounted) return;
          analyser.getByteFrequencyData(dataArray);
          const avg = dataArray.reduce((sum, v) => sum + v, 0) / Math.max(1, dataArray.length);
          const pct = Math.min(100, Math.round((avg / 140) * 100));
          setVolumeLevel(pct);

          if (avg > 8) {
            setHasSignal(true);
            quietFramesRef.current = 0;
            setIsTooQuiet(false);
          } else {
            quietFramesRef.current += 1;
            if (quietFramesRef.current > 75) setIsTooQuiet(true);
          }

          const bars = [];
          const step = Math.max(1, Math.floor(dataArray.length / barsCount));
          for (let i = 0; i < barsCount; i++) {
            const rawVal = dataArray[i * step] || 0;
            bars.push(Math.min(100, Math.max(12, Math.round((rawVal / 255) * 100))));
          }
          setFrequencies(bars);
          animFrameRef.current = requestAnimationFrame(updateFreq);
        };

        animFrameRef.current = requestAnimationFrame(updateFreq);
      } catch (error) {
        if (!isMounted) return;
        mediaStreamRef.current?.getTracks().forEach(track => track.stop());
        setIsLiveMic(false);
        setMicError(
          error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError'
            ? 'denied'
            : error.name === 'NotFoundError'
            ? 'missing'
            : 'unavailable'
        );
      }
    }

    setupMic();

    return () => {
      isMounted = false;
      setIsLiveMic(false);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (workletNodeRef.current) {
        try {
          workletNodeRef.current.port.onmessage = null;
          workletNodeRef.current.disconnect();
        } catch {}
        workletNodeRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach(t => t.stop());
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, [isRecording, barsCount, retryTrigger]);

  return {
    frequencies: isRecording ? frequencies : Array(barsCount).fill(14),
    volumeLevel: isRecording ? volumeLevel : 0,
    isTooQuiet: isRecording && isTooQuiet,
    isLiveMic: isRecording && isLiveMic,
    micError,
    hasSignal,
    stopRecordingBlob,
    clearMicError: () => setMicError(null),
  };
}
