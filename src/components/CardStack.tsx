import { Component, createRef } from 'react';
import type { ReactNode } from 'react';

interface StackProps {
  draws: number;
  children: ReactNode;
}

interface DiscardSnapshot {
  face: HTMLElement;
  scrollTop: number;
  height: number;
  top: number;
  transform: string;
  opacity: string;
}

export class CardStack extends Component<StackProps> {
  private stack = createRef<HTMLDivElement>();
  private discard = createRef<HTMLDivElement>();
  private arrival?: Animation;

  getSnapshotBeforeUpdate(previous: StackProps): DiscardSnapshot | null {
    const stack = this.stack.current!;
    const card = stack.firstElementChild;
    if (previous.draws >= this.props.draws || !(card instanceof HTMLElement)
      || card.classList.contains('empty-card') || !card.animate
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;

    // Copy the painted face before React updates it, without keeping its live controls mounted.
    const face = card.cloneNode(true) as HTMLElement;
    face.classList.replace('playing-card', 'discarded-card');
    face.querySelector('.card-artwork')?.classList.replace('card-artwork', 'discarded-artwork');
    face.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    face.querySelectorAll('audio, .private-options').forEach(node => node.remove());
    const { transform, opacity } = getComputedStyle(card);
    return {
      face, transform, opacity, height: stack.clientHeight, top: stack.getBoundingClientRect().top,
      scrollTop: card.querySelector('.card-scroll')?.scrollTop ?? 0,
    };
  }

  componentDidUpdate(previous: StackProps, _state: unknown, snapshot: DiscardSnapshot | null) {
    if (previous.draws === this.props.draws) return;
    const discard = this.discard.current!;
    this.arrival?.cancel();
    discard.replaceChildren();
    if (!snapshot) return;

    const stack = this.stack.current!;
    const { face, scrollTop, height, top, transform, opacity } = snapshot;
    discard.style.top = `${top - stack.getBoundingClientRect().top}px`;
    discard.style.height = `${height}px`;
    discard.append(face);
    const scroll = face.querySelector('.card-scroll');
    if (scroll) scroll.scrollTop = scrollTop;

    face.animate([
      { transform, opacity, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'translate3d(2%, -1%, 0) rotate(1.5deg) scale(.99)', opacity: 1, offset: .18, easing: 'cubic-bezier(.45,.02,.9,.64)' },
      { transform: 'translate3d(calc(-50vw - 65%), -12%, 0) rotate(-15deg) scale(.94)', opacity: .85 },
    ], { duration: 265, fill: 'forwards' }).onfinish = () => face.remove();

    const next = stack.firstElementChild as HTMLElement;
    this.arrival = next.animate([
      { transform: 'translate3d(13%, 4%, 0) rotate(4deg) scale(.935)', opacity: .55, easing: 'cubic-bezier(.16,.8,.24,1)' },
      { transform: 'translate3d(-.75%, -.3%, 0) rotate(-.45deg) scale(1.004)', opacity: 1, offset: .78, easing: 'ease-out' },
      { transform: 'none', opacity: 1 },
    ], { delay: 18, duration: 300, fill: 'backwards' });
  }

  render() {
    return <div className="card-stack" ref={this.stack}>
      {this.props.children}
      <div className="card-discard" ref={this.discard} aria-hidden="true" inert />
    </div>;
  }
}
