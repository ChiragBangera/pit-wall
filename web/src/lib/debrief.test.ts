import { buildFacts } from "./debrief";
import type { CarsResponse, RaceResponse, SeasonRound } from "./types";

const round: SeasonRound = {
  round: 1, name: "Test GP", date: "2026-03-01", country: "X", done: true,
  race: [
    { code: "AAA", number: "1", name: "Ann Alpha", team: "Alpha", position: 1, grid: 1, points: 25, status: "Finished", laps: 50 },
    { code: "BBB", number: "2", name: "Bo Bravo", team: "Bravo", position: 2, grid: 9, points: 18, status: "Finished", laps: 50 },
    { code: "CCC", number: "3", name: "Cy Charlie", team: "Charlie", position: 20, grid: 2, points: 0, status: "Collision", laps: 12 },
  ],
};

const race = {
  laps: { driver: ["AAA", "BBB", "CCC"], lap: [1, 1, 1], position: [1, 5, 8] },
  pace: [
    { driver: "AAA", team: "Alpha", laps: 40, median: 90, median_fuel_corrected: 90, best: 89 },
    { driver: "BBB", team: "Bravo", laps: 40, median: 90.4, median_fuel_corrected: 90.4, best: 89 },
  ],
  neutralisations: [{ kind: "SC", start_t: 100, end_t: 200, start_lap: 10, end_lap: 12 }],
  pit_stops: [
    { driver: "BBB", lap: 10, pit_lane_time: 20, stationary: 2.4, official_pit_lane: 20, compound_from: "SOFT", compound_to: "HARD", position_before: 6, position_after: 3, under_neutralisation: true },
  ],
  overtakes: { BBB: 9, AAA: 1 },
} as unknown as RaceResponse;

const cars = {
  teams: [
    { team: "Alpha", times: [60, 20, 10, 10] },
    { team: "Bravo", times: [60.4, 20, 10, 10] },
    { team: "Charlie", times: [60.9, 20, 10, 10] },
  ],
} as unknown as CarsResponse;

describe("buildFacts", () => {
  const facts = buildFacts(round, race, cars);
  const byId = (id: string) => facts.find((f) => f.id === id)?.text;

  it("states the winner and whether it was from pole", () => {
    expect(byId("winner")).toBe("Ann Alpha won from pole for Alpha.");
  });
  it("reports big first-lap movements only", () => {
    expect(byId("lap1-up")).toBe("BBB gained 4 places on the first lap, P9 to P5.");
    expect(byId("lap1-down")).toBe("CCC lost 6 places on the first lap, P2 to P8.");
  });
  it("compares race pace between different teams", () => {
    expect(byId("pace")).toBe("Alpha had the quickest race pace, 0.40 s a lap clear of Bravo.");
  });
  it("credits places gained by pitting under a Safety Car", () => {
    expect(facts.find((f) => f.id.startsWith("neutral"))?.text).toBe("Safety Car on laps 10 to 12. BBB gained 3 places by pitting under it.");
  });
  it("includes passes, stops, retirements and the biggest mover", () => {
    expect(byId("overtakes")).toBe("BBB made the most on-track passes: 9.");
    expect(byId("stop")).toBe("BBB had the quickest published pit stop, 2.4 s on lap 10.");
    expect(byId("retired")).toBe("1 driver did not finish: CCC.");
    expect(byId("mover")).toBe("Bo Bravo finished 7 places above where they started, P9 to P2.");
  });
  it("finds straight-line advantage and quali-versus-race swings", () => {
    expect(byId("straights")).toBe("Alpha were quickest on the straights, 0.40 s a lap clear of the next car.");
    expect(byId("swing")).toBeUndefined(); // Charlie has no race pace entry, Alpha and Bravo keep their order
  });
  it("omits facts whose evidence is missing", () => {
    const bare = buildFacts(round, null, null).map((f) => f.id);
    expect(bare).toEqual(["winner", "mover"]);
  });
});
