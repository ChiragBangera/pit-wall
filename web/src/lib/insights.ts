import type { Corner } from "@/lib/types";

export interface Swing {
  from: number;
  to: number;
  /** Seconds gained by the first lap over the second in the stretch (negative = lost). */
  gain: number;
  where: string;
}

function label(corners: Corner[], from: number, to: number): string {
  const inside = corners.filter((c) => c.s >= from - 40 && c.s <= to + 40);
  if (inside.length === 0) return "straight";
  const first = inside[0]!;
  const last = inside[inside.length - 1]!;
  const name = (c: Corner) => `T${c.number}${c.letter}`;
  return first === last ? name(first) : `${name(first)}–${name(last)}`;
}

/**
 * Merge neighbouring stretches that moved time the same way, then return the biggest swings.
 * Stretches inside the noise floor are ignored, so a swing is never just timing jitter.
 */
export function biggestSwings(segments: { edges: number[]; loss: number[] }, corners: Corner[], noiseFloor = 0.02, limit = 5): Swing[] {
  const merged: Swing[] = [];
  segments.loss.forEach((loss, i) => {
    const from = segments.edges[i] ?? 0;
    const to = segments.edges[i + 1] ?? from;
    if (Math.abs(loss) < noiseFloor) return;
    const previous = merged[merged.length - 1];
    if (previous && previous.to === from && Math.sign(previous.gain) === Math.sign(loss)) {
      previous.to = to;
      previous.gain += loss;
    } else {
      merged.push({ from, to, gain: loss, where: "" });
    }
  });
  return merged
    .map((m) => ({ ...m, where: label(corners, m.from, m.to) }))
    .sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain))
    .slice(0, limit);
}
