import { Component, createRef } from 'react';
import type { ReactNode } from 'react';

interface StackProps {
  cardId: string | undefined;
  drawSerial: number;
  children: ReactNode;
}

interface DiscardSnapshot {
  face: HTMLElement;
  scrollTop: number;
  width: number;
  height: number;
  top: number;
  transform: string;
}

interface DrawSnapshot {
  outgoing: DiscardSnapshot | null;
}

export class CardStack extends Component<StackProps> {
  private stack = createRef<HTMLDivElement>();
  private discard = createRef<HTMLDivElement>();
  private arrival?: Animation;
  private departure?: Animation;

  getSnapshotBeforeUpdate(previous: StackProps): DrawSnapshot | null {
    const stack = this.stack.current;
    if (!this.props.cardId || previous.cardId === this.props.cardId
      || previous.drawSerial >= this.props.drawSerial || !stack?.animate) return null;

    const card = stack.firstElementChild;
    if (!previous.cardId || !(card instanceof HTMLElement)) return { outgoing: null };

    // Copy the painted face before React updates it, without keeping its live controls mounted.
    const face = card.cloneNode(true) as HTMLElement;
    face.classList.replace('playing-card', 'discarded-card');
    face.querySelector('.card-artwork')?.classList.replace('card-artwork', 'discarded-artwork');
    face.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    face.querySelectorAll('audio, .private-options').forEach(node => node.remove());
    const { top, width, height } = stack.getBoundingClientRect();
    return { outgoing: {
      face, top, width, height, transform: getComputedStyle(card).transform,
      scrollTop: card.querySelector('.card-scroll')?.scrollTop ?? 0,
    } };
  }

  componentDidUpdate(previous: StackProps, _state: unknown, snapshot: DrawSnapshot | null) {
    if (previous.cardId === this.props.cardId) return;
    const discard = this.discard.current!;
    this.arrival?.cancel();
    this.departure?.cancel();
    discard.replaceChildren();
    if (!snapshot) return;

    const stack = this.stack.current!;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (snapshot.outgoing) {
      const { face, scrollTop, width, height, top, transform } = snapshot.outgoing;
      discard.style.top = `${top - stack.getBoundingClientRect().top}px`;
      discard.style.height = `${height}px`;
      discard.append(face);
      const scroll = face.querySelector('.card-scroll');
      if (scroll) scroll.scrollTop = scrollTop;

      // The extra travel lets the rotated corners clear the edge of the game screen.
      const travel = Math.ceil(width + height * .18 + 24);
      this.departure = reducedMotion
        ? face.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, fill: 'forwards' })
        : face.animate([
          { transform, easing: 'cubic-bezier(.22,.55,.55,1)' },
          { transform: 'translate3d(-12%, -1.5%, 0) rotate(-4deg) scale(.99)', offset: .28, easing: 'cubic-bezier(.52,.04,.82,.66)' },
          { transform: `translate3d(-${travel}px, -9%, 0) rotate(-14deg) scale(.94)` },
        ], { duration: 330, fill: 'forwards' });
      this.departure.onfinish = () => face.remove();
      if (reducedMotion) return;
    }

    const next = stack.firstElementChild as HTMLElement;
    if (reducedMotion) {
      this.arrival = next.animate([{ opacity: .65 }, { opacity: 1 }], { duration: 110 });
      return;
    }
    const { width, height } = stack.getBoundingClientRect();
    const travel = Math.ceil(width + height * .07 + 20);
    this.arrival = next.animate([
      { transform: `translate3d(${travel}px, 4%, 0) rotate(7deg) scale(.96)`, easing: 'cubic-bezier(.3,.65,.28,1)' },
      { transform: 'translate3d(-2%, -.5%, 0) rotate(-1deg) scale(1.005)', offset: .78, easing: 'ease-out' },
      { transform: 'none' },
    ], { delay: snapshot.outgoing ? 120 : 0, duration: 420, fill: 'backwards' });
  }

  componentWillUnmount() {
    this.arrival?.cancel();
    this.departure?.cancel();
  }

  render() {
    return <div className="card-stack" ref={this.stack}>
      {this.props.children}
      <div className="card-discard" ref={this.discard} aria-hidden="true" inert />
    </div>;
  }
}
