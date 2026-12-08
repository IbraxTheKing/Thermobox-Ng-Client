/**
 * Préférences of the Linux app: a choice of three or more (the row's buttons, .tb-segmented) as
 * the AdwComboRow of libadwaita: the value chosen at the end of the row, with its arrow; the row
 * pressed, a popover lists the choices, a check on the one in use. The buttons stay in the row,
 * hidden: picking a choice presses its button, so the page does what it always did; their state
 * (aria-checked, disabled) is followed. Two choices stay side by side (AdwToggleGroup).
 *
 * Returns the function that stops following the rows.
 */
const ARROW =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function adwComboRows(body: HTMLElement, dialog: HTMLElement): () => void {
  const doc = body.ownerDocument;
  let popover: HTMLElement | null = null;
  let opener: HTMLElement | null = null;

  const choices = (group: HTMLElement) => [...group.querySelectorAll<HTMLButtonElement>(':scope > button[role="radio"]')];
  const label = (b: HTMLButtonElement) => b.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  /** The value shown, the state followed. */
  function sync(group: HTMLElement, combo: HTMLButtonElement): void {
    const list = choices(group);
    const on = list.find((b) => b.getAttribute('aria-checked') === 'true');
    combo.querySelector('.tb-adw-combo-value')!.textContent = on ? label(on) : '';
    combo.disabled = list.every((b) => b.disabled);
  }

  function close(focus = true): void {
    popover?.remove();
    popover = null;
    opener?.setAttribute('aria-expanded', 'false');
    if (focus) opener?.focus({ preventScroll: true });
    opener = null;
  }

  function open(group: HTMLElement, combo: HTMLButtonElement): void {
    close(false);
    opener = combo;
    combo.setAttribute('aria-expanded', 'true');
    const list = doc.createElement('div');
    list.className = 'tb-adw-popover';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', group.getAttribute('aria-label') ?? '');
    for (const b of choices(group)) {
      const item = doc.createElement('button');
      item.type = 'button';
      item.className = 'tb-adw-popover-item';
      item.setAttribute('role', 'option');
      const on = b.getAttribute('aria-checked') === 'true';
      item.setAttribute('aria-selected', String(on));
      item.disabled = b.disabled;
      item.innerHTML = `<span></span>${on ? CHECK : ''}`;
      item.firstElementChild!.textContent = label(b);
      item.addEventListener('click', () => {
        b.click();
        close();
      });
      list.append(item);
    }
    list.addEventListener('keydown', (e) => {
      const items = [...list.querySelectorAll<HTMLButtonElement>('.tb-adw-popover-item:not(:disabled)')];
      const i = items.indexOf(doc.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    // Under the value, its end aligned with the row's (as GtkPopover from an AdwComboRow)
    dialog.append(list);
    const r = combo.getBoundingClientRect();
    const d = dialog.getBoundingClientRect();
    const below = d.bottom - r.bottom > list.offsetHeight + 12 || r.top - d.top < list.offsetHeight + 12;
    list.style.right = `${Math.max(8, d.right - r.right)}px`;
    list.style.top = below ? `${r.bottom - d.top + 6}px` : `${r.top - d.top - list.offsetHeight - 6}px`;
    popover = list;
    (list.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? list.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
  }

  const followed = new Map<HTMLElement, { combo: HTMLButtonElement; watch: MutationObserver }>();

  function enhance(): void {
    for (const group of body.querySelectorAll<HTMLElement>('.tb-pref > .tb-segmented[role="radiogroup"]')) {
      if (followed.has(group) || choices(group).length < 3) continue;
      const combo = doc.createElement('button');
      combo.type = 'button';
      combo.className = 'tb-adw-combo';
      combo.setAttribute('aria-haspopup', 'listbox');
      combo.setAttribute('aria-expanded', 'false');
      combo.setAttribute('aria-label', group.getAttribute('aria-label') ?? '');
      combo.innerHTML = `<span class="tb-adw-combo-value"></span>${ARROW}`;
      combo.addEventListener('click', () => (popover && opener === combo ? close() : open(group, combo)));
      group.classList.add('tb-adw-combo-source');
      group.after(combo);
      // The whole row opens it, as an AdwComboRow (not its links or other controls)
      const row = group.parentElement!;
      row.classList.add('tb-adw-combo-row');
      row.addEventListener('click', (e) => {
        if (e.target === row || (e.target as Element).closest('.tb-pref-text, .tb-section-icon')) {
          if (!(e.target as Element).closest('a, button, input, select')) combo.click();
        }
      });
      const watch = new MutationObserver(() => sync(group, combo));
      watch.observe(group, { subtree: true, attributes: true, attributeFilter: ['aria-checked', 'disabled'], childList: true, characterData: true });
      sync(group, combo);
      followed.set(group, { combo, watch });
    }
    // Rows gone (the page changed what it shows): let them go
    for (const [group, f] of followed) {
      if (group.isConnected) continue;
      f.watch.disconnect();
      followed.delete(group);
    }
  }

  const rows = new MutationObserver(() => enhance());
  rows.observe(body, { childList: true, subtree: true });
  enhance();

  // A press elsewhere closes the popover (as GtkPopover)
  const outside = (e: PointerEvent) => {
    if (popover && !popover.contains(e.target as Node) && !opener?.contains(e.target as Node)) close(false);
  };
  doc.addEventListener('pointerdown', outside, true);
  body.addEventListener('scroll', () => close(false), { passive: true });

  return () => {
    rows.disconnect();
    for (const f of followed.values()) f.watch.disconnect();
    followed.clear();
    doc.removeEventListener('pointerdown', outside, true);
    close(false);
  };
}
