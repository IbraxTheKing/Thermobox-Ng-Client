/**
 * The wheel of a mouse, macOS app: what it scrolls when WebKit does not.
 *
 * In the app, the trackpad scrolls but the wheel of a classic mouse (no phases, steps of a line)
 * may not, anywhere. Each vertical wheel event is checked: if what it should scroll has not moved
 * shortly after, it is scrolled here, by the same amount. When WebKit does scroll, nothing is done
 * (no double scroll); the trackpad, the horizontal swipe (swipe.ts), a pinch and what a page
 * handles itself (preventDefault) are left alone.
 */

/** How long WebKit has to start scrolling before this does. */
const WAIT = 60;
/** px of a line (deltaMode 1), as WebKit counts them. */
const LINE = 40;

/** The element [e] would scroll vertically by [dy]: the nearest that can, else the page. */
function scroller(target: EventTarget | null, dy: number): Element | null {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const o = getComputedStyle(el).overflowY;
    if (o !== 'auto' && o !== 'scroll' && el !== document.scrollingElement) continue;
    if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return el;
  }
  const page = document.scrollingElement;
  if (!page) return null;
  return (dy < 0 ? page.scrollTop > 0 : page.scrollTop + page.clientHeight < page.scrollHeight - 1) ? page : null;
}

let started = false;

/** Once per window (desktop.service.ts). */
export function startMouseWheel(): void {
  if (started) return;
  started = true;
  // Bubbling and passive: after the page and the swipe had their say
  addEventListener(
    'wheel',
    (e) => {
      if (e.defaultPrevented || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const el = scroller(e.target, e.deltaY);
      if (!el) return;
      const dy = e.deltaMode === 1 ? e.deltaY * LINE : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
      const before = el.scrollTop;
      setTimeout(() => {
        if (el.scrollTop === before) el.scrollBy({ top: dy, behavior: 'instant' });
      }, WAIT);
    },
    { passive: true },
  );
}
