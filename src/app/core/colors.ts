import { signal } from '@angular/core';

/**
 * Colours that follow the temperatures, for the two looks (tokens.css):
 *
 * - Panel: the gap to the setpoint on a continuous diverging scale, as a thermal camera: blue
 *   too cold, the enamel of the page when right, red too hot. A room at its setpoint does not
 *   draw the eye; one that drifts does, more as it drifts further.
 * - Home: by default the gap to the setpoint too, in the soft colours of a home: blue when the
 *   room is below what was asked, green when it is right, ochre then red above. Or, a choice of
 *   the Preferences page, the temperature itself, as a weather app (cool blue, soft green around
 *   20-21 °C, ochre, then red).
 *
 * The tolerance (Preferences, or the scale of the dashboard in Panel) stretches the gap scales:
 * with 2°, a room 1° away is only half as coloured as with 1°.
 *
 * Celsius in, CSS colours out; the unit shown (°C / °F) does not change them.
 */

type Rgb = [number, number, number];

/** A scale: from each temperature (or gap) on, its colour. */
export type Stops = [number, string][];

/**
 * The colours of « Maison » (a temperature, a gap to the setpoint) and how they soften into the
 * page. ThermoBox's here; a platform may put its own (the Linux app: the palette of GNOME,
 * platforms/linux/gnome-colors.ts), before Angular starts.
 */
export interface RoomPalette {
  temperature: Stops;
  /** A temperature not known. */
  unknown: string;
  deltaHome: Stops;
  tintSoft(color: string, dark: boolean): string;
  tintStrong(color: string, dark: boolean): string;
}

const DELTA_LIGHT: [number, Rgb][] = [
  [-2.5, [47, 95, 174]],
  [-1.2, [169, 193, 226]],
  [-0.5, [183, 219, 193]],
  [0, [172, 213, 183]],
  [0.5, [183, 219, 193]],
  [1.2, [240, 180, 143]],
  [2.5, [201, 74, 53]],
];
const DELTA_DARK: [number, Rgb][] = [
  [-2.5, [70, 115, 196]],
  [-1.2, [43, 68, 103]],
  [-0.5, [34, 72, 52]],
  [0, [33, 80, 55]],
  [0.5, [34, 72, 52]],
  [1.2, [110, 64, 42]],
  [2.5, [200, 82, 60]],
];

export interface CellColor {
  background: string;
  text: string;
  /** Text of a lower contrast (path, gap). */
  soft: string;
}

/** Colour of a room for its gap to the setpoint (Celsius); null: not known. */
export function deltaColor(rawDelta: number | null, dark: boolean, tolerance = 1): CellColor {
  const own = stateScale();
  const scale = own ? (dark ? own.dark : own.light) : dark ? DELTA_DARK : DELTA_LIGHT;
  const delta = rawDelta == null ? null : rawDelta / tolerance;
  if (delta == null || isNaN(delta)) {
    return dark
      ? { background: 'rgb(33, 39, 36)', text: '#9aa49e', soft: '#7c8680' }
      : { background: 'rgb(236, 238, 233)', text: '#5d6862', soft: '#7c8680' };
  }
  const e = Math.max(scale[0][0], Math.min(scale[scale.length - 1][0], delta));
  let rgb: Rgb = scale[0][1];
  for (let i = 1; i < scale.length; i++) {
    const [a, ca] = scale[i - 1];
    const [b, cb] = scale[i];
    if (e <= b) {
      const t = (e - a) / (b - a);
      rgb = ca.map((v, j) => Math.round(v + (cb[j] - v) * t)) as Rgb;
      break;
    }
  }
  const light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 150;
  return {
    background: `rgb(${rgb.join(', ')})`,
    text: light ? '#1d2421' : '#ffffff',
    soft: light ? 'rgba(29, 36, 33, .66)' : 'rgba(255, 255, 255, .78)',
  };
}

const TEMPERATURE: Stops = [
  [16, '#3d6cb4'],
  [18.5, '#2e8ca0'],
  [20, '#3a8f78'],
  [21.8, '#5f9a57'],
  [23, '#c08a3a'],
  [24.5, '#d0663f'],
  [26, '#c2413a'],
];

/** Colour of a temperature itself (Celsius), mixed in OKLCH between its stops; null: grey. */
export function temperatureColor(t: number | null): string {
  if (t == null || isNaN(t)) return palette.unknown;
  return mix(stateScale()?.temperature ?? palette.temperature, t);
}

const DELTA_HOME: Stops = [
  [-2.5, '#3d6cb4'],
  [-1.2, '#2e8ca0'],
  [-0.5, '#3a8f78'],
  [0.5, '#4f9762'],
  [0.95, '#c08a3a'],
  [1.7, '#d0663f'],
  [2.5, '#c2413a'],
];

/** Home: colour of a gap to the setpoint (Celsius, stretched by the tolerance). */
export function homeDeltaColor(delta: number, tolerance = 1): string {
  return mix(stateScale()?.deltaHome ?? palette.deltaHome, delta / tolerance);
}

export type HomeColors = 'delta' | 'temperature';

/**
 * Home: the colour of a room, as the Preferences page asks. By gap, a room without setpoint
 * falls back on its temperature.
 */
export function roomColor(
  temperature: number | null | undefined,
  setpoint: number | null | undefined,
  mode: HomeColors,
  tolerance = 1,
): string {
  if (mode === 'delta' && temperature != null && setpoint != null)
    return homeDeltaColor(temperature - setpoint, tolerance);
  return temperatureColor(temperature ?? null);
}

function mix(stops: Stops, x: number): string {
  const v = Math.max(stops[0][0], Math.min(stops[stops.length - 1][0], x));
  for (let i = 1; i < stops.length; i++) {
    const [a, ca] = stops[i - 1];
    const [b, cb] = stops[i];
    if (v <= b)
      return `color-mix(in oklch, ${cb} ${Math.round(((v - a) / (b - a)) * 100)}%, ${ca})`;
  }
  return stops[stops.length - 1][1];
}

/*
 * The mixes into the page are in OKLab, not OKLCH: a grey has a faint hue of its own (the blue
 * grey of the cards of Adwaita, the green grey of ThermoBox), and WebKit (the Linux app, Safari)
 * turned around the colour wheel towards it in OKLCH: yellow came out mauve, green blue. Chromium
 * gave nearly the same colours both ways. Between two colours of a scale (mix), OKLCH stays.
 */

/**
 * The same colour, softened into the page (tiles, background of a room's page). Into the page of
 * ThermoBox, not the page of the accent: a blue page would turn a comfortable green into blue.
 */
export function tintSoft(color: string, dark: boolean): string {
  return palette.tintSoft(color, dark);
}

/** The same colour, for text and lines on its soft tint. */
export function tintStrong(color: string, dark: boolean): string {
  return palette.tintStrong(color, dark);
}

/** ThermoBox's colours, made for its green-grey page. */
const THERMOBOX: RoomPalette = {
  temperature: TEMPERATURE,
  unknown: '#8a9690',
  deltaHome: DELTA_HOME,
  tintSoft: (color, dark) => `color-mix(in oklab, ${color} ${dark ? 30 : 24}%, var(--tb-tint-base, var(--tb-background)))`,
  tintStrong: (color, dark) =>
    dark ? `color-mix(in oklab, ${color} 72%, #ffffff)` : `color-mix(in oklab, ${color} 78%, #1d2421)`,
};

let palette: RoomPalette = THERMOBOX;

/** The colours of a platform, in the place of ThermoBox's (before Angular starts). */
export function usePalette(p: RoomPalette): void {
  palette = p;
}

// ============================================================== the colours of the states, chosen

/**
 * The three colours of the states chosen in Préférences (or those of a colour-blind mode): below
 * the setpoint (en chauffe), at it (stable), above it (trop chaud). Every scale of the rooms is
 * then made of them: the cards of « Maison », the squares of the panel, the colours by
 * temperature. null: the colours of ThermoBox (or of the platform).
 */
export interface StateColors {
  below: string;
  stable: string;
  above: string;
}

interface StateScale {
  light: [number, Rgb][];
  dark: [number, Rgb][];
  deltaHome: Stops;
  temperature: Stops;
}

/** A signal: what is coloured by the scales follows a change at once. */
const stateScale = signal<StateScale | null>(null);

function rgbOf(hex: string): Rgb {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** [a] into [b], [t] of [a] (0 to 1). */
function blend(a: Rgb, b: Rgb, t: number): Rgb {
  return a.map((v, i) => Math.round(v * t + b[i] * (1 - t))) as Rgb;
}

const PAGE_LIGHT: Rgb = [236, 238, 233];
const PAGE_DARK: Rgb = [33, 39, 36];

/** Uses [c] for every scale of the rooms; null: back to the colours of ThermoBox. */
export function useStateColors(c: StateColors | null): void {
  if (!c) {
    stateScale.set(null);
    return;
  }
  const [below, stable, above] = [rgbOf(c.below), rgbOf(c.stable), rgbOf(c.above)];
  const panel = (page: Rgb, soft: number): [number, Rgb][] => [
    [-2.5, below],
    [-1.2, blend(below, page, 0.5)],
    [-0.5, blend(stable, page, soft)],
    [0, blend(stable, page, soft + 0.06)],
    [0.5, blend(stable, page, soft)],
    [1.2, blend(above, page, 0.5)],
    [2.5, above],
  ];
  const mid = (a: string, b: string) => `color-mix(in oklch, ${a} 50%, ${b})`;
  stateScale.set({
    light: panel(PAGE_LIGHT, 0.3),
    dark: panel(PAGE_DARK, 0.35),
    deltaHome: [
      [-2.5, c.below],
      [-1.2, mid(c.below, c.stable)],
      [-0.5, c.stable],
      [0.5, c.stable],
      [0.95, mid(c.stable, c.above)],
      [2.5, c.above],
    ],
    temperature: [
      [16, c.below],
      [18.5, mid(c.below, c.stable)],
      [20.5, c.stable],
      [22, c.stable],
      [24, mid(c.stable, c.above)],
      [26, c.above],
    ],
  });
}
