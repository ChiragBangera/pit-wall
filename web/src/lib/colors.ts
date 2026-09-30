/** Team and driver colours, adjusted so they stay readable on the current ground. */

export type Theme = "light" | "dark";

const FALLBACK = "#8a97a4";

function parse(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
}

export function luminance(hex: string): number {
  const rgb = parse(hex);
  if (!rgb) return 0.5;
  const lin = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mix(hex: string, towards: string, amount: number): string {
  const a = parse(hex);
  const b = parse(towards);
  if (!a || !b) return hex;
  return toHex([a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount]);
}

const GROUND: Record<Theme, string> = { light: "#f7f9fa", dark: "#16202a" };

/** Nudge a colour until it reaches at least 2.4:1 against the plotting surface. */
export function onGround(hex: string | null | undefined, theme: Theme): string {
  let color = hex && parse(hex) ? hex : FALLBACK;
  const target = theme === "light" ? "#16212c" : "#ffffff";
  for (let i = 0; i < 8 && contrast(color, GROUND[theme]) < 2.4; i++) color = mix(color, target, 0.18);
  return color;
}

export interface LineStyle {
  color: string;
  dash: boolean;
  lightness: number;
}

/**
 * Colour and stroke for each selected lap. Laps of the same team share the team colour and
 * are told apart by a dashed stroke, so colour keeps meaning "this car".
 */
export function lapStyles(laps: { color: string | null; team: string }[], theme: Theme): LineStyle[] {
  const seen = new Map<string, number>();
  return laps.map((lap) => {
    const index = seen.get(lap.team) ?? 0;
    seen.set(lap.team, index + 1);
    return { color: onGround(lap.color, theme), dash: index > 0, lightness: index };
  });
}
