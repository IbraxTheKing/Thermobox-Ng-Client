/**
 * Préférences › Rendu › Images par seconde, the Linux app: the animations of the page (CSS
 * animations and transitions, Web Animations) drawn at most [fps] times a second. WebKitGTK has
 * no such setting: while one runs, it is held (paused) and moved on by hand at that rate, so the
 * page is painted again only then — less work for the processor or a modest graphics card. null:
 * at the pace of the screen (nothing held).
 *
 * Held only while it runs forwards from the timeline of the document; at its end it is finished
 * (its promise, transitionend…), an endless one (a spinner) goes round.
 */
interface Held {
  /** performance.now() when its current time was 0. */
  origin: number;
  rate: number;
}

let fps: number | null = null;
let timer = 0;
const held = new Map<Animation, Held>();

export function setFrameCap(value: number | null): void {
  fps = value && value > 0 ? value : null;
  clearInterval(timer);
  timer = 0;
  if (fps == null) {
    release();
    return;
  }
  timer = setInterval(tick, 1000 / fps) as unknown as number;
  tick();
}

/** Every animation goes on by itself again, where it is. */
function release(): void {
  for (const [a, h] of held) {
    try {
      if (a.playState === 'paused') {
        a.currentTime = (performance.now() - h.origin) * h.rate;
        a.play();
      }
    } catch {
      // Cancelled meanwhile
    }
  }
  held.clear();
}

function tick(): void {
  const now = performance.now();
  // Those that started since: held from where they are
  for (const a of document.getAnimations()) {
    if (held.has(a) || a.playState !== 'running' || a.timeline !== document.timeline) continue;
    const rate = a.playbackRate;
    const t = a.currentTime;
    if (rate <= 0 || typeof t !== 'number') continue;
    held.set(a, { origin: now - t / rate, rate });
    a.pause();
  }
  for (const [a, h] of held) {
    // Played again, cancelled or reversed by the page: its own again
    if (a.playState !== 'paused' || a.playbackRate !== h.rate) {
      held.delete(a);
      continue;
    }
    const t = (now - h.origin) * h.rate;
    const end = a.effect?.getComputedTiming().endTime;
    if (typeof end === 'number' && Number.isFinite(end) && t >= end) {
      held.delete(a);
      a.finish();
    } else {
      a.currentTime = t;
    }
  }
}
