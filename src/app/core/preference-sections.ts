import { Injectable, signal } from '@angular/core';

/** A section of Préférences: a group of the page, or a page of groups (GNOME). */
export interface PreferenceSection {
  id: string;
  label: string;
  icon: string;
}

/**
 * The sections of Préférences and the one shown, shared by the page and the window around it:
 * the dialog of the Linux app shows them in its header bar (AdwViewSwitcher), [hosted] then.
 */
@Injectable({ providedIn: 'root' })
export class PreferenceSectionsService {
  readonly sections = signal<PreferenceSection[]>([]);
  /** The section shown; 'all': every group (not with pages). */
  readonly current = signal<string>('all');
  /** Shown by the window around the page (its header bar), not above the groups. */
  readonly hosted = signal(false);
}
