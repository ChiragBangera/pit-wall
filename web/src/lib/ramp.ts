import type { Theme } from "./colors";

type Rgb = [number, number, number];

const RAMPS: Record<"blue" | "orange", Record<Theme, [Rgb, Rgb]>> = {
  blue: {
    light: [[222, 233, 247], [24, 74, 152]],
    dark: [[76, 100, 146], [150, 196, 252]],
  },
  orange: {
    light: [[250, 232, 220], [176, 66, 18]],
    dark: [[110, 76, 58], [246, 156, 96]],
  },
};

/** One hue, light to dark (dark to light on a dark ground): magnitude, never a rainbow. */
export function sequential(hue: "blue" | "orange", t: number, theme: Theme): string {
  const [a, b] = RAMPS[hue][theme];
  const k = Math.max(0, Math.min(1, t));
  const c = a.map((v, i) => Math.round(v + (b[i]! - v) * k));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
