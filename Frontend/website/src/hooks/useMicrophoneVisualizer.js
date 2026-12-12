import { useState, useEffect, useRef, useCallback } from 'react';

export function useMicrophoneVisualizer(isRecording, barsCount = 19) {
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
  const chunksRef = useRef([]);
  const quietFramesRef = useRef(0);

  const stopRecordingBlob = useCallback(() => {
    return new Promise(resolve => {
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

    async function setupMic() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Web Audio getUserMedia not supported');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!isMounted) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        mediaStreamRef.current = stream;

        if (typeof MediaRecorder !== 'undefined') {
          try {
            const recorder = new MediaRecorder(stream);
            mediaRecorderRef.current = recorder;
            recorder.ondataavailable = e => {
              if (e.data?.size > 0) chunksRef.current.push(e.data);
            };
            recorder.start(250);
          } catch {}
        }

        const AudioContext = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioContext();
        audioContextRef.current = audioCtx;
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;

        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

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
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach(t => t.stop());
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, [isRecording, barsCount]);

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
