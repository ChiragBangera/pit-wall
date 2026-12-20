import { benchmarks, pairedGaps } from "./progress";
import { bestPair, gain, strongest } from "./telemetry";
import type { LapRow, Turn } from "./types";

const row = (driver: string, time: number, lap = 1): LapRow => ({
  driver,
  lap,
  team: driver === "CCC" ? "B" : "A",
  lap_time: time,
  quality: "good",
  compound: "SOFT",
  tyre_life: 4,
  clean: true,
  timing_valid: true,
  comparable: true,
  track_status: "1",
  pit_in: false,
  pit_out: false,
});
const field = [
  row("AAA", 90),
  row("AAA", 89, 2),
  row("BBB", 91),
  { ...row("CCC", 88), clean: false, compound: "HARD" },
  { ...row("DDD", 87), comparable: false },
];

it("defaults to distinct drivers without needing a practice classification", () => {
  expect(bestPair(field, "FP2")).toEqual(["FP2:CCC:1", "FP2:AAA:2"]);
  expect(bestPair([row("AAA", 80)], "R")).toEqual([]);
});
it("rebuilds the field reference when the sample changes", () => {
  const all = benchmarks(field, "", false);
  expect(all[0]?.lap.driver).toBe("CCC");
  expect(benchmarks(field, "SOFT", false)[0]?.lap.driver).toBe("AAA");
  const green = pairedGaps(benchmarks(field, "", true), "A");
  expect(green.mean).toBeCloseTo(100 / 89);
  expect(green.split).toBe(2);
  expect(green.pair[0]?.count).toBe(2);
  expect(pairedGaps(all, "B").mean).toBeNull();
});
it("chooses the largest absolute turn difference and keeps the gain direction", () => {
  const turn = (a: number, b: number) => ({ values: [{ time: a }, { time: b }] }) as Turn;
  const selected = strongest([turn(3, 3.1), turn(4.5, 4)]);
  expect(gain(selected!)).toBe(-0.5);
});
