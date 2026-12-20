import type { LapRow } from "./types";
import { orderedLaps } from "./telemetry";

export function benchmarks(rows: LapRow[], compound: string, green: boolean) {
  const ordered = orderedLaps(rows).filter((l) => (!green || l.clean) && (!compound || l.compound === compound));
  const best = [...new Set(ordered.map((l) => l.driver))].map((d) => ordered.find((l) => l.driver === d)!);
  const benchmark = best[0]?.lap_time;
  return best.map((lap) => ({
    lap,
    gap: (lap.lap_time! / benchmark! - 1) * 100,
    count: ordered.filter((l) => l.driver === lap.driver).length,
  }));
}

export function pairedGaps(field: ReturnType<typeof benchmarks>, team: string) {
  const pair = field.filter((r) => r.lap.team === team);
  const mean = pair.length === 2 ? (pair[0]!.gap + pair[1]!.gap) / 2 : null;
  const split = pair.length === 2 ? pair[1]!.lap.lap_time! - pair[0]!.lap.lap_time! : null;
  return { pair, mean, split };
}
