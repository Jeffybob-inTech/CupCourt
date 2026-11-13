import { useEffect, useRef, useState } from 'react';
import { CircleStop, Mic, RotateCcw } from 'lucide-react';

function audioRecorder(stream: MediaStream) {
  const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
    .find(type => MediaRecorder.isTypeSupported?.(type));
  if (mimeType) {
    try {
      return new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
    } catch {
      // A browser can advertise a codec it cannot use with the current input.
    }
  }
  return new MediaRecorder(stream);
}

export function AudioRecorder({ seconds, disabled, onSave }: {
  seconds: number;
  disabled: boolean;
  onSave: (blob: Blob) => Promise<boolean>;
}) {
  const [status, setStatus] = useState<'ready' | 'asking' | 'recording' | 'saving' | 'error'>('ready');
  const [remaining, setRemaining] = useState(seconds);
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const ticker = useRef<number | undefined>(undefined);
  const operation = useRef(0);

  function stopTracks() {
    window.clearTimeout(timer.current);
    window.clearInterval(ticker.current);
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
  }

  function discard() {
    operation.current += 1;
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
    recorder.current = null;
    stopTracks();
  }

  useEffect(() => {
    const interrupt = () => {
      if (document.hidden && (stream.current || recorder.current)) {
        discard();
        setError('Recording was interrupted. Try again or pass.');
        setStatus('error');
      }
    };
    document.addEventListener('visibilitychange', interrupt);
    return () => {
      document.removeEventListener('visibilitychange', interrupt);
      discard();
    };
  }, []);

  async function begin() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record here. Pass to keep playing.');
      setStatus('error');
      return;
    }
    setStatus('asking');
    setError('');
    const current = ++operation.current;
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (current !== operation.current) {
        audio.getTracks().forEach(track => track.stop());
        return;
      }
      if (document.hidden) {
        audio.getTracks().forEach(track => track.stop());
        throw new Error('Recording was interrupted. Try again or pass.');
      }
      stream.current = audio;
      const mic = audioRecorder(audio);
      recorder.current = mic;
      const chunks: Blob[] = [];
      mic.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      mic.onerror = () => {
        if (current !== operation.current) return;
        discard();
        setError('The browser interrupted the recording. Try again or pass.');
        setStatus('error');
      };
      mic.onstop = async () => {
        if (current !== operation.current) return;
        recorder.current = null;
        stopTracks();
        const clip = new Blob(chunks, { type: mic.mimeType || chunks[0]?.type });
        if (!clip.size || clip.size > 1024 * 1024) {
          setError('That clip could not be saved. Try again or pass.');
          setStatus('error');
          return;
        }
        setStatus('saving');
        const saved = await onSave(clip);
        if (!saved && current === operation.current) {
          setError('That clip could not be saved. Try again or pass.');
          setStatus('error');
        }
      };
      mic.start();
      setRemaining(seconds);
      setStatus('recording');
      const deadline = Date.now() + seconds * 1000;
      ticker.current = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 120);
      timer.current = window.setTimeout(() => { if (mic.state === 'recording') mic.stop(); }, seconds * 1000);
    } catch (cause) {
      if (current !== operation.current) return;
      discard();
      const denied = cause instanceof Error && cause.name === 'NotAllowedError';
      setError(denied ? 'Microphone access was declined. Retry or pass.' : 'The microphone is unavailable. Retry or pass.');
      setStatus('error');
    }
  }

  return (
    <div className="card-controls">
      <button className="card-option audio-button" disabled={disabled || status === 'asking' || status === 'saving'}
        onClick={() => status === 'recording' ? recorder.current?.stop() : void begin()}>
        {status === 'recording' ? <CircleStop size={19} /> : status === 'error' ? <RotateCcw size={18} /> : <Mic size={19} />}
        {status === 'recording' ? `Stop recording · ${remaining}s` : status === 'error' ? 'Retry recording' : status === 'asking' ? 'Waiting for microphone…' : status === 'saving' ? 'Saving recording…' : 'Record meow'}
      </button>
      {error ? <p className="card-detail" role="status">{error}</p> : <p className="card-detail">Up to {seconds} seconds · Stored on this phone</p>}
    </div>
  );
}
