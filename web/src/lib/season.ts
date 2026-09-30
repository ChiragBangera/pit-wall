import type { SeasonResponse, SeasonRound } from "./types";

export interface DriverSummary {
  code: string;
  name: string;
  team: string;
  color: string | null;
  points: number;
  wins: number;
  podiums: number;
  poles: number;
  avgFinish: number | null;
  dnfs: number;
}

const finished = (status: string) => status === "Finished" || /^\+\d+ Lap/.test(status);

export function driverSummaries(season: SeasonResponse): DriverSummary[] {
  const done = season.rounds.filter((r) => r.done);
  const latest = done[done.length - 1];
  const info = new Map(season.drivers.map((d) => [d.code, d]));
  const codes = new Set<string>(Object.keys(latest?.driver_points ?? {}));
  return [...codes]
    .map((code) => {
      const rows = done.flatMap((r) => (r.race ?? []).filter((x) => x.code === code));
      const classified = rows.filter((x) => finished(x.status));
      const d = info.get(code);
      return {
        code,
        name: d?.name ?? code,
        team: rows[rows.length - 1]?.team ?? d?.team ?? "",
        color: d?.color ?? null,
        points: latest?.driver_points?.[code] ?? 0,
        wins: latest?.driver_wins?.[code] ?? 0,
        podiums: rows.filter((x) => x.position <= 3 && finished(x.status)).length,
        poles: done.filter((r) => r.quali?.find((q) => q.code === code)?.position === 1).length,
        avgFinish: classified.length ? classified.reduce((a, b) => a + b.position, 0) / classified.length : null,
        dnfs: rows.filter((x) => !finished(x.status)).length,
      };
    })
    .sort((a, b) => b.points - a.points);
}

export interface TeamSummary {
  team: string;
  color: string | null;
  points: number;
  drivers: string[];
}

export function teamSummaries(season: SeasonResponse): TeamSummary[] {
  const done = season.rounds.filter((r) => r.done);
  const latest = done[done.length - 1];
  return Object.entries(latest?.team_points ?? {})
    .map(([team, points]) => ({
      team,
      color: season.team_colors[team] ?? null,
      points,
      drivers: [...new Set(done.flatMap((r) => (r.race ?? []).filter((x) => x.team === team).map((x) => x.code)))],
    }))
    .sort((a, b) => b.points - a.points);
}

export interface Head2Head {
  team: string;
  a: string;
  b: string;
  qualiA: number;
  qualiB: number;
  raceA: number;
  raceB: number;
  qualiGapPct: number | null;
  paceGapPct: number | null;
  pointsA: number;
  pointsB: number;
}

/** Teammates compared on the rounds they both took part in. Gaps are positive when `a` is quicker. */
export function headToHeads(season: SeasonResponse): Head2Head[] {
  const done = season.rounds.filter((r) => r.done);
  const teams = teamSummaries(season);
  const out: Head2Head[] = [];
  for (const t of teams) {
    if (t.drivers.length < 2) continue;
    const [a, b] = t.drivers.slice(0, 2) as [string, string];
    let qa = 0, qb = 0, ra = 0, rb = 0, pa = 0, pb = 0;
    const qg: number[] = [];
    const pg: number[] = [];
    for (const r of done) {
      const qA = r.quali?.find((q) => q.code === a);
      const qB = r.quali?.find((q) => q.code === b);
      if (qA && qB) {
        if (qA.position < qB.position) qa++;
        else qb++;
        if (qA.best && qB.best) qg.push(((qB.best - qA.best) / Math.min(qA.best, qB.best)) * 100);
      }
      const rA = r.race?.find((x) => x.code === a);
      const rB = r.race?.find((x) => x.code === b);
      if (rA && rB) {
        if (rA.position < rB.position) ra++;
        else rb++;
        pa += rA.points;
        pb += rB.points;
      }
      const cA = r.pace?.find((x) => x.code === a);
      const cB = r.pace?.find((x) => x.code === b);
      if (cA && cB) pg.push(cB.gap_pct - cA.gap_pct);
    }
    const mean = (v: number[]) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
    out.push({ team: t.team, a, b, qualiA: qa, qualiB: qb, raceA: ra, raceB: rb, qualiGapPct: mean(qg), paceGapPct: mean(pg), pointsA: pa, pointsB: pb });
  }
  return out;
}

export function completedRounds(season: SeasonResponse): SeasonRound[] {
  return season.rounds.filter((r) => r.done);
}
