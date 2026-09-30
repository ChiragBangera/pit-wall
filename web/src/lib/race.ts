import type { RaceLaps, RaceResponse } from "./types";

export interface LapPoint {
  lap: number;
  lap_time: number | null;
  position: number | null;
  gap: number | null;
  compound: string | null;
  tyre_life: number | null;
  stint: number | null;
  pit_in: boolean;
  pit_out: boolean;
  track_status: string;
  deleted: boolean;
}

export function groupLaps(laps: RaceLaps): Map<string, LapPoint[]> {
  const out = new Map<string, LapPoint[]>();
  laps.driver.forEach((driver, i) => {
    const list = out.get(driver) ?? [];
    list.push({
      lap: laps.lap[i]!,
      lap_time: laps.lap_time[i] ?? null,
      position: laps.position[i] ?? null,
      gap: laps.gap[i] ?? null,
      compound: laps.compound[i] ?? null,
      tyre_life: laps.tyre_life[i] ?? null,
      stint: laps.stint[i] ?? null,
      pit_in: laps.pit_in[i] ?? false,
      pit_out: laps.pit_out[i] ?? false,
      track_status: laps.track_status[i] ?? "",
      deleted: laps.deleted[i] ?? false,
    });
    out.set(driver, list);
  });
  for (const list of out.values()) list.sort((a, b) => a.lap - b.lap);
  return out;
}

/** A lap is representative of pace when the track was green and it was not a pit lap. */
export function isRepresentative(p: LapPoint): boolean {
  return p.track_status === "1" && !p.pit_in && !p.pit_out && !p.deleted && p.lap > 1 && p.lap_time != null;
}

export const COMPOUNDS: Record<string, { letter: string; label: string; fill: string }> = {
  SOFT: { letter: "S", label: "Soft", fill: "#e5322d" },
  MEDIUM: { letter: "M", label: "Medium", fill: "#f4c20d" },
  HARD: { letter: "H", label: "Hard", fill: "#e9edf0" },
  INTERMEDIATE: { letter: "I", label: "Intermediate", fill: "#3fae49" },
  WET: { letter: "W", label: "Wet", fill: "#2f6fd6" },
};

export function compoundOf(name: string | null | undefined) {
  return COMPOUNDS[(name ?? "").toUpperCase()] ?? { letter: "?", label: "Unknown", fill: "#9aa5b1" };
}

/** Finishing order of drivers, with retirements last in the order they left. */
export function finishingOrder(race: RaceResponse): string[] {
  return [...race.drivers]
    .sort((a, b) => (a.position ?? 99) - (b.position ?? 99))
    .map((d) => d.abbr);
}
