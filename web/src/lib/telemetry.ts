import { invoke } from "@tauri-apps/api/core";
import { desktop } from "./desktop";
import type { DuelResponse, LapRow, SessionCode, Turn } from "./types";

export function orderedLaps(laps: LapRow[]) {
  return laps.filter((l) => l.comparable && l.lap_time != null).sort((a, b) => a.lap_time! - b.lap_time!);
}

export function lapRef(code: SessionCode, lap: LapRow) {
  return `${code}:${lap.driver}:${lap.lap}`;
}

export function bestPair(laps: LapRow[], code: SessionCode) {
  const ranked = orderedLaps(laps);
  const first = ranked[0],
    second = ranked.find((l) => l.driver !== first?.driver) ?? ranked[1];
  return first && second ? [lapRef(code, first), lapRef(code, second)] : [];
}

export const inks = ["var(--lap-a)", "var(--lap-b)"];
export const gain = (t: Turn) => t.values[1]!.time - t.values[0]!.time;
export const strongest = (turns: Turn[]) => turns.toSorted((a, b) => Math.abs(gain(b)) - Math.abs(gain(a)))[0];
export const indexAt = (data: DuelResponse, s: number) =>
  s >= data.length ? data.s.length - 1 : Math.min(data.s.length - 1, Math.max(0, Math.round(s / data.step)));

export function exportTraces(data: DuelResponse) {
  const fields = ["t", "speed", "throttle", "brake", "gear", "accel", "rpm"] as const;
  const names = ["elapsed_s", "speed_kmh", "throttle_pct", "brake_on", "gear", "accel_100m_ms2", "rpm"];
  const head = ["distance_m", ...data.laps.flatMap((l) => names.map((n) => l.ref + "_" + n)), "gap_B_minus_A_s"];
  const rows = data.s.map((s, i) =>
    [s, ...data.laps.flatMap((l) => fields.map((k) => l[k][i])), data.delta[0]?.[i]].join(","),
  );
  const csv = [head.join(","), ...rows].join("\n");
  const filename = `PitWall-${data.year}-R${data.round}-${data.laps.map((l) => l.ref.replaceAll(":", "-")).join("_")}.csv`;
  if (desktop) {
    void invoke("save_csv", { filename, csv }).catch(() =>
      window.alert("The CSV could not be saved. Choose a writable folder and try again."),
    );
    return;
  }
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
