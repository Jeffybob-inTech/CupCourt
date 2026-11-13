import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { ChevronLeft, X } from 'lucide-react';

export function Overlay({ title, onClose, onBack, children }: {
  title: string; onClose: () => void; onBack?: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => { element?.close(); if (opener?.isConnected) opener.focus(); };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [title]);

  return (
    <dialog className="overlay" ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="overlay-panel">
        <header className="overlay-header">
          {onBack && <button className="icon-button" aria-label="Back to menu" onClick={onBack}><ChevronLeft size={21} /></button>}
          <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
          <button className="icon-button overlay-close" aria-label="Close" onClick={onClose}><X size={22} /></button>
        </header>
        <div className="overlay-body" key={title}>{children}</div>
      </div>
    </dialog>
  );
}
