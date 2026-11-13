import { useEffect, useRef, useState } from 'react';
import { AudioLines, Pause, Play } from 'lucide-react';
import { recording } from '../lib/indexedDb.ts';
import type { Choice } from '../game/types.ts';

export function AudioComparison({ sessionId, media, busy, choose, missing }: {
  sessionId: string; media: string[]; busy: boolean;
  choose: (choice: Choice) => void; missing: (id: string) => void;
}) {
  const [urls, setUrls] = useState<string[]>([]);
  const [playing, setPlaying] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const elements = useRef<Array<HTMLAudioElement | null>>([]);
  const mediaKey = media.join(',');
  const onMissing = useRef(missing);
  onMissing.current = missing;

  useEffect(() => {
    const ids = mediaKey.split(',').filter(Boolean);
    let alive = true;
    const created: string[] = [];
    void Promise.all(ids.map(id => recording(id, sessionId).catch(() => null))).then(blobs => {
      if (!alive) return;
      const index = blobs.findIndex(blob => !blob);
      if (index >= 0) {
        setError(true);
        onMissing.current(ids[index]);
        return;
      }
      for (const blob of blobs) if (blob) created.push(URL.createObjectURL(blob));
      setUrls(created);
    });
    return () => {
      alive = false;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [mediaKey, sessionId]);

  async function toggle(index: number) {
    const current = elements.current[index];
    if (!current) return;
    setError(false);
    if (!current.paused) {
      current.pause();
      setPlaying(null);
      return;
    }
    elements.current.forEach((element, other) => { if (element && other !== index) element.pause(); });
    try {
      await current.play();
      setPlaying(index);
    } catch {
      setPlaying(null);
      setError(true);
    }
  }

  return (
    <div className="card-controls">
      <div className="option-grid">
        {['A', 'B'].map((label, index) => (
          <div key={label}>
            <audio src={urls[index]} preload="metadata" ref={element => { elements.current[index] = element; }}
              onEnded={() => setPlaying(null)} onError={() => setError(true)} />
            <button className="card-option" disabled={!urls[index] || busy} onClick={() => void toggle(index)}>
              {playing === index ? <Pause size={15} /> : <Play size={15} />} {playing === index ? 'Pause' : 'Play'} meow {label}
            </button>
          </div>
        ))}
      </div>
      {error && <p className="card-detail" role="status">That clip could not play. Try again or pass.</p>}
      <div className="option-grid comparison-votes">
        <button className="card-option" disabled={urls.length < 2 || busy} onClick={() => choose('a')}><AudioLines size={16} /> A wins</button>
        <button className="card-option" disabled={urls.length < 2 || busy} onClick={() => choose('b')}><AudioLines size={16} /> B wins</button>
      </div>
      <button className="card-text-button" disabled={urls.length < 2 || busy} onClick={() => choose('tie')}>Call it a tie</button>
    </div>
  );
}
