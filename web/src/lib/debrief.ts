import type { CarsResponse, RaceResponse, SeasonRound } from "./types";

export interface Fact {
  id: string;
  /** One plain sentence stating what happened, with the number that proves it. */
  text: string;
  /** Where to see the evidence. */
  link: { label: string; to: "race" | "cars" | "duel" | "track" | "season" };
}

const podium = (n: number) => `P${n}`;

/**
 * Facts about a weekend, each computed from data already on screen elsewhere. A fact only appears
 * when its number clears a threshold, so a quiet race gets a short list rather than padding.
 */
export function buildFacts(round: SeasonRound, race: RaceResponse | null, cars: CarsResponse | null): Fact[] {
  const facts: Fact[] = [];
  const results = round.race ?? [];
  const winner = results.find((r) => r.position === 1);
  if (winner) {
    facts.push({
      id: "winner",
      text: winner.grid === 1 ? `${winner.name} won from pole for ${winner.team}.` : `${winner.name} won for ${winner.team} after starting ${podium(winner.grid)}.`,
      link: { label: "Race story", to: "race" },
    });
  }

  if (race) {
    const first = new Map<string, number>();
    race.laps.driver.forEach((d, i) => {
      if (race.laps.lap[i] === 1 && race.laps.position[i] != null) first.set(d, race.laps.position[i] as number);
    });
    let best: { code: string; gain: number; from: number; to: number } | null = null;
    let worst: { code: string; gain: number; from: number; to: number } | null = null;
    for (const r of results) {
      const at = first.get(r.code);
      if (at == null || r.grid < 1) continue;
      const gain = r.grid - at;
      if (!best || gain > best.gain) best = { code: r.code, gain, from: r.grid, to: at };
      if (!worst || gain < worst.gain) worst = { code: r.code, gain, from: r.grid, to: at };
    }
    if (best && best.gain >= 3) {
      facts.push({ id: "lap1-up", text: `${best.code} gained ${best.gain} places on the first lap, ${podium(best.from)} to ${podium(best.to)}.`, link: { label: "Lap chart", to: "race" } });
    }
    if (worst && worst.gain <= -3) {
      facts.push({ id: "lap1-down", text: `${worst.code} lost ${-worst.gain} places on the first lap, ${podium(worst.from)} to ${podium(worst.to)}.`, link: { label: "Lap chart", to: "race" } });
    }

    const pace = race.pace;
    const quickest = pace[0];
    const other = pace.find((p) => quickest && p.team !== quickest.team);
    if (quickest && other) {
      const gap = other.median_fuel_corrected - quickest.median_fuel_corrected;
      facts.push({
        id: "pace",
        text: `${quickest.team} had the quickest race pace, ${gap.toFixed(2)} s a lap clear of ${other.team}.`,
        link: { label: "Race pace", to: "race" },
      });
    }

    for (const n of race.neutralisations) {
      const label = n.kind === "RED" ? "Red flag" : n.kind === "VSC" ? "Virtual Safety Car" : "Safety Car";
      const beneficiaries = race.pit_stops
        .filter((p) => p.under_neutralisation && p.position_before != null && p.position_after != null && p.lap >= n.start_lap - 1 && p.lap <= n.end_lap + 1)
        .map((p) => ({ driver: p.driver, gain: (p.position_before as number) - (p.position_after as number) }))
        .sort((a, b) => b.gain - a.gain);
      const top = beneficiaries[0];
      facts.push({
        id: `neutral-${n.start_t}`,
        text: `${label} on laps ${n.start_lap} to ${n.end_lap}.${top && top.gain >= 2 ? ` ${top.driver} gained ${top.gain} places by pitting under it.` : ""}`,
        link: { label: "Strategy", to: "race" },
      });
    }

    const passes = Object.entries(race.overtakes).sort((a, b) => b[1] - a[1])[0];
    if (passes && passes[1] >= 5) {
      facts.push({ id: "overtakes", text: `${passes[0]} made the most on-track passes: ${passes[1]}.`, link: { label: "Overtakes", to: "race" } });
    }

    const stop = race.pit_stops.filter((p) => p.stationary != null).sort((a, b) => (a.stationary as number) - (b.stationary as number))[0];
    if (stop) {
      facts.push({ id: "stop", text: `${stop.driver} had the quickest published pit stop, ${(stop.stationary as number).toFixed(1)} s on lap ${stop.lap}.`, link: { label: "Pit stops", to: "race" } });
    }

    const retired = results.filter((r) => r.status !== "Finished" && !/^\+\d+ Lap/.test(r.status));
    if (retired.length > 0) {
      const names = retired.slice(0, 4).map((r) => r.code).join(", ");
      facts.push({ id: "retired", text: `${retired.length} ${retired.length === 1 ? "driver" : "drivers"} did not finish: ${names}${retired.length > 4 ? " and more" : ""}.`, link: { label: "Lap chart", to: "race" } });
    }
  }

  const mover = [...results].filter((r) => r.grid >= 1).sort((a, b) => b.grid - b.position - (a.grid - a.position))[0];
  if (mover && mover.grid - mover.position >= 5) {
    facts.push({ id: "mover", text: `${mover.name} finished ${mover.grid - mover.position} places above where they started, ${podium(mover.grid)} to ${podium(mover.position)}.`, link: { label: "Lap chart", to: "race" } });
  }

  if (cars && cars.teams.length >= 3) {
    const byStraights = [...cars.teams].sort((a, b) => (a.times[0] ?? 0) - (b.times[0] ?? 0));
    const lead = byStraights[0];
    const next = byStraights[1];
    if (lead && next && (next.times[0] ?? 0) - (lead.times[0] ?? 0) >= 0.15) {
      facts.push({
        id: "straights",
        text: `${lead.team} were quickest on the straights, ${((next.times[0] ?? 0) - (lead.times[0] ?? 0)).toFixed(2)} s a lap clear of the next car.`,
        link: { label: "Cars", to: "cars" },
      });
    }
    const qualiRank = new Map(cars.teams.map((t, i) => [t.team, i + 1]));
    const paceTeams: string[] = [];
    for (const p of race?.pace ?? []) if (!paceTeams.includes(p.team)) paceTeams.push(p.team);
    const swing = paceTeams
      .map((team, i) => ({ team, qualifying: qualiRank.get(team), race: i + 1 }))
      .filter((t): t is { team: string; qualifying: number; race: number } => t.qualifying != null)
      .sort((a, b) => Math.abs(b.qualifying - b.race) - Math.abs(a.qualifying - a.race))[0];
    if (swing && Math.abs(swing.qualifying - swing.race) >= 2) {
      facts.push({
        id: "swing",
        text: `${swing.team} were ${ordinal(swing.qualifying)} quickest in qualifying but ${ordinal(swing.race)} on race pace.`,
        link: { label: "Cars", to: "cars" },
      });
    }
  }
  return facts;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}
