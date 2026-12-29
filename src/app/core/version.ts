/** Written by scripts/build.mjs (npm run build), « dev » / empty otherwise (angular.json). */
declare const THERMOBOX_VERSION: string;
declare const THERMOBOX_COMMIT: string;

/** Version of this client: the GitHub tag that was built (26.11.0, 26.11.0-beta.2…), or "dev". */
export const VERSION_CLIENT: string = typeof THERMOBOX_VERSION === 'string' ? THERMOBOX_VERSION : 'dev';
/** Commit that was built (7 characters), empty when unknown. */
export const COMMIT_CLIENT: string = typeof THERMOBOX_COMMIT === 'string' ? THERMOBOX_COMMIT : '';

const RANKS: Record<string, number> = { nightly: 0, alpha: 1, beta: 2, rc: 3 };

/**
 * Version number, of the client and of the ThermoBox server (common/update/Version.kt):
 * `YY.M.PATCH` (no leading zero in the month since 27.1), maybe followed by a prerelease (`-nightly.N`, `-beta.N`, `-rc.N`, or
 * `-nightly-N`), `v` prefix accepted.
 * - The server: a monthly series (`26.11`) whose versions are compatible with each other, the
 *   update from one to another is a patch (corrective), a new series a feature update.
 * - The client is a rolling release: PATCH counts every update of the month, fixes and features
 *   alike (26.12.0, 26.12.1… then 27.1.0); its updates have no type.
 * - `-lts`: a long-term support version of the server (26.10.8-lts), stable, not a prerelease: a
 *   server on an LTS only goes to a newer LTS.
 */
export class Version {
  private constructor(
    readonly tag: string,
    readonly year: number,
    readonly month: number,
    readonly patch: number,
    /** nightly, beta, rc…; null for a stable version. */
    readonly prerelease: string | null,
    readonly prereleaseNumber: number,
  ) {}

  static read(tag: string | null | undefined): Version | null {
    // YY.M.PATCH, the month without a leading zero since 27.1 (27.01.0 still read: the same
    // version); without a patch, 27.1 and 27.1-alpha.1 are 27.1.0 and 27.1.0-alpha.1
    const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([A-Za-z]+)[.-]?(\d+)?)?$/.exec(tag?.trim() ?? '');
    if (!m || +m[2] < 1 || +m[2] > 12) return null;
    return new Version(tag!.trim(), +m[1], +m[2], m[3] ? +m[3] : 0, m[4]?.toLowerCase() ?? null, m[5] ? +m[5] : 0);
  }

  /** Long-term support (`-lts`). */
  get isLts(): boolean {
    return this.prerelease === 'lts';
  }

  /** A test version (nightly, beta, rc…); an LTS is not one. */
  get isPrerelease(): boolean {
    return this.prerelease != null && !this.isLts;
  }

  /** stable, lts, nightly, beta, rc… */
  get channel(): string {
    return this.prerelease ?? 'stable';
  }

  /** « 26.11 », « 27.1 » */
  get series(): string {
    return `${this.year}.${this.month}`;
  }

  sameSeries(other: Version): boolean {
    return this.year === other.year && this.month === other.month;
  }

  compare(o: Version): number {
    const d = this.year - o.year || this.month - o.month || this.patch - o.patch;
    if (d) return d;
    // A stable (an LTS too) comes after all its prereleases; the same number: the LTS after
    if (!this.isPrerelease || !o.isPrerelease) return Number(!this.isPrerelease) - Number(!o.isPrerelease) || Number(this.isLts) - Number(o.isLts);
    const mine = this.prerelease!;
    const theirs = o.prerelease!;
    return (
      (RANKS[mine] ?? 9) - (RANKS[theirs] ?? 9) ||
      mine.localeCompare(theirs) ||
      this.prereleaseNumber - o.prereleaseNumber
    );
  }
}

/** « Corrective » / « Fonctionnelle » for the type of an update (the server's typeLabel is English since 26.12). */
export function updateTypeLabel(type: string): string {
  return ({ PATCH: $localize`Corrective`, FEATURE: $localize`Fonctionnelle` } as Record<string, string>)[type] ?? type;
}
