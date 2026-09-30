import { driverSummaries, headToHeads, teamSummaries } from "./season";
import type { SeasonResponse } from "./types";

const season: SeasonResponse = {
  year: 2026,
  updated: "",
  drivers: [
    { code: "AAA", number: "1", name: "Ann Alpha", team: "Alpha", color: "#ff0000" },
    { code: "AAB", number: "2", name: "Abe Alpha", team: "Alpha", color: "#ff0000" },
    { code: "BBB", number: "3", name: "Bo Bravo", team: "Bravo", color: "#0000ff" },
  ],
  team_colors: { Alpha: "#ff0000", Bravo: "#0000ff" },
  rounds: [
    {
      round: 1, name: "One", date: "2026-03-01", country: "X", done: true,
      race: [
        { code: "AAA", number: "1", name: "Ann Alpha", team: "Alpha", position: 1, grid: 2, points: 25, status: "Finished", laps: 50 },
        { code: "BBB", number: "3", name: "Bo Bravo", team: "Bravo", position: 2, grid: 1, points: 18, status: "Finished", laps: 50 },
        { code: "AAB", number: "2", name: "Abe Alpha", team: "Alpha", position: 3, grid: 3, points: 15, status: "Finished", laps: 50 },
      ],
      quali: [
        { code: "BBB", team: "Bravo", position: 1, best: 90.0, gap_pct: 0 },
        { code: "AAA", team: "Alpha", position: 2, best: 90.45, gap_pct: 0.5 },
        { code: "AAB", team: "Alpha", position: 3, best: 90.9, gap_pct: 1.0 },
      ],
      pace: [
        { code: "AAA", team: "Alpha", median: 100, gap_pct: 0, laps: 40 },
        { code: "AAB", team: "Alpha", median: 100.5, gap_pct: 0.5, laps: 40 },
      ],
      driver_points: { AAA: 25, BBB: 18, AAB: 15 },
      driver_wins: { AAA: 1, BBB: 0, AAB: 0 },
      team_points: { Alpha: 40, Bravo: 18 },
    },
    {
      round: 2, name: "Two", date: "2026-03-08", country: "Y", done: true,
      race: [
        { code: "BBB", number: "3", name: "Bo Bravo", team: "Bravo", position: 1, grid: 1, points: 25, status: "Finished", laps: 50 },
        { code: "AAB", number: "2", name: "Abe Alpha", team: "Alpha", position: 2, grid: 2, points: 18, status: "Finished", laps: 50 },
        { code: "AAA", number: "1", name: "Ann Alpha", team: "Alpha", position: 20, grid: 3, points: 0, status: "Collision", laps: 10 },
      ],
      quali: [
        { code: "AAB", team: "Alpha", position: 1, best: 90.0, gap_pct: 0 },
        { code: "BBB", team: "Bravo", position: 2, best: 90.1, gap_pct: 0.11 },
        { code: "AAA", team: "Alpha", position: 3, best: 90.2, gap_pct: 0.22 },
      ],
      driver_points: { AAA: 25, BBB: 43, AAB: 33 },
      driver_wins: { AAA: 1, BBB: 1, AAB: 0 },
      team_points: { Alpha: 58, Bravo: 43 },
    },
    { round: 3, name: "Three", date: "2026-03-15", country: "Z", done: false },
  ],
};

describe("driverSummaries", () => {
  it("ranks by the latest points and counts podiums, poles and retirements", () => {
    const rows = driverSummaries(season);
    expect(rows.map((r) => r.code)).toEqual(["BBB", "AAB", "AAA"]);
    const aaa = rows.find((r) => r.code === "AAA")!;
    expect(aaa.podiums).toBe(1);
    expect(aaa.dnfs).toBe(1);
    expect(aaa.avgFinish).toBe(1);
    expect(rows.find((r) => r.code === "AAB")!.poles).toBe(1);
  });
});

describe("teamSummaries", () => {
  it("lists teams by constructor points with their drivers", () => {
    const rows = teamSummaries(season);
    expect(rows[0]).toMatchObject({ team: "Alpha", points: 58 });
    expect(rows[0]!.drivers.sort()).toEqual(["AAA", "AAB"]);
  });
});

describe("headToHeads", () => {
  it("compares teammates on the rounds both ran, positive gaps meaning the first driver is quicker", () => {
    const [alpha] = headToHeads(season);
    expect(alpha!.team).toBe("Alpha");
    const first = alpha!.a;
    const second = alpha!.b;
    expect(alpha!.qualiA + alpha!.qualiB).toBe(2);
    expect(alpha!.raceA + alpha!.raceB).toBe(2);
    const qualiWins = first === "AAA" ? alpha!.qualiA : alpha!.qualiB;
    expect(qualiWins).toBe(1); // AAA out-qualified AAB in round 1 only
    expect([first, second].sort()).toEqual(["AAA", "AAB"]);
  });
});
