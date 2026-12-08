import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, afterNextRender, inject } from '@angular/core';

import { TARGET } from '../../platforms/current';
import { PreferencesService } from './preferences';

interface FlipState {
  rect: DOMRect;
  favorite: boolean;
  /** The element itself: shown again where it was, fading out, if the change removes it. */
  el: HTMLElement;
  /** On screen before the change. */
  visible: boolean;
}

/** Ease-out with a slight overshoot, as the springs of iOS / Material. */
const SPRING = 'cubic-bezier(.2, .9, .25, 1.08)';

/**
 * Lists that rearrange themselves (tbFlip of the JSF interface): when a change moves, adds or
 * removes the elements marked data-flip="key" (cards of the dashboard, rows of Gestion…), each one
 * glides from where it was to where it is now, the new ones rise in one after the other, the ones
 * that go fade out where they were. A room put in the favourites flies from its building to the
 * favourites, its star spins.
 *
 *   this.flip.animate(() => this.search.set(v));
 *
 * Only transform and opacity, with the Web Animations API: the compositor does it. Only what is on
 * screen before or after moves (the rest is placed at once), each on a layer of its own while it
 * moves, and the platform sets the pace (TARGET.traits.flipPace: quicker in the Linux app, where
 * WebKitGTK paints each frame).
 */
@Injectable({ providedIn: 'root' })
export class FlipService {
  private readonly doc = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly prefs = inject(PreferencesService);
  private readonly pace = TARGET.traits.flipPace;

  /** Runs [change] (signals), then animates the [data-flip] elements to their new places. */
  animate(change: () => void): void {
    if (!this.prefs.animate()) {
      change();
      return;
    }
    const before = this.measure();
    change();
    afterNextRender({ read: () => this.play(before) }, { injector: this.injector });
  }

  private measure(): Map<string, FlipState> {
    const m = new Map<string, FlipState>();
    for (const el of this.doc.querySelectorAll<HTMLElement>('[data-flip]')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      m.set(el.dataset['flip']!, { rect, el, favorite: !!el.querySelector('.tb-fav-on'), visible: onScreen(rect) });
    }
    return m;
  }

  private play(before: Map<string, FlipState>): void {
    let added = 0;
    const present = new Set<string>();
    const moving: HTMLElement[] = [];
    for (const el of this.doc.querySelectorAll<HTMLElement>('[data-flip]')) {
      const key = el.dataset['flip']!;
      present.add(key);
      const a = before.get(key);
      const now = el.getBoundingClientRect();
      if (!now.width && !now.height) continue;
      if (a) {
        const dx = a.rect.left - now.left;
        const dy = a.rect.top - now.top;
        // Off screen before and after: in its place at once
        if ((Math.abs(dx) > 1 || Math.abs(dy) > 1) && (a.visible || onScreen(now))) {
          // Far moves (a card going to the favourites) take a little longer
          const duration = Math.min(820, 480 + Math.hypot(dx, dy) * 0.25) * this.pace;
          moving.push(el);
          el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing: SPRING });
        }
        const star = el.querySelector<HTMLElement>(':is(.tb-fav, .tb-room-tile-favorite) .pi');
        const favorite = !!el.querySelector('.tb-fav-on');
        if (star && favorite !== a.favorite) {
          star.animate(
            favorite
              ? [{ transform: 'scale(.2) rotate(-144deg)' }, { transform: 'scale(1.35) rotate(12deg)', offset: 0.6 }, { transform: 'none' }]
              : [{ transform: 'scale(1.3)' }, { transform: 'scale(.8)', offset: 0.5 }, { transform: 'none' }],
            { duration: (favorite ? 650 : 380) * this.pace, easing: 'ease-out' },
          );
        }
      } else if (onScreen(now)) {
        el.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], {
          duration: 460 * this.pace,
          delay: Math.min(added++, 10) * 35 * this.pace,
          easing: SPRING,
          fill: 'backwards',
        });
      }
    }
    // The moving ones on layers of their own while they move (the compositor moves them, nothing
    // painted again); back to the page once there
    for (const el of moving) {
      el.style.willChange = 'transform';
      void Promise.allSettled(el.getAnimations().map((x) => x.finished)).then(() => (el.style.willChange = ''));
    }
    // Gone: the element itself (taken out of the page by the change) fades out where it was
    for (const [key, a] of before) {
      if (present.has(key) || !a.visible) continue;
      // Still in the page under another key: a copy
      const f = a.el.isConnected ? (a.el.cloneNode(true) as HTMLElement) : a.el;
      f.removeAttribute('id');
      f.removeAttribute('data-flip');
      f.setAttribute('aria-hidden', 'true');
      f.querySelectorAll('[data-flip], [data-vt]').forEach((x) => x.removeAttribute('data-flip'));
      Object.assign(f.style, {
        position: 'fixed',
        left: `${a.rect.left}px`,
        top: `${a.rect.top}px`,
        width: `${a.rect.width}px`,
        height: `${a.rect.height}px`,
        margin: '0',
        zIndex: '5',
        pointerEvents: 'none',
        viewTransitionName: 'none',
      });
      this.doc.body.appendChild(f);
      f.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px)' }], {
        duration: 300 * this.pace,
        easing: 'ease-in',
        fill: 'forwards',
      }).finished.then(
        () => f.remove(),
        () => f.remove(),
      );
    }
  }
}

function onScreen(r: DOMRect): boolean {
  return r.bottom > 0 && r.top < innerHeight;
}
