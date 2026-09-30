import { biggestSwings } from "./insights";

const corners = [
  { number: 1, letter: "", s: 150, x: 0, y: 0, angle: 0, offset_m: 0 },
  { number: 2, letter: "", s: 450, x: 0, y: 0, angle: 0, offset_m: 0 },
];

describe("biggestSwings", () => {
  it("merges adjacent stretches that lost time the same way and names the corner", () => {
    const segments = { edges: [0, 100, 200, 300, 400, 500], loss: [0.01, 0.08, 0.06, 0.0, -0.05] };
    const swings = biggestSwings(segments, corners);
    expect(swings[0]).toMatchObject({ from: 100, to: 300, where: "T1" });
    expect(swings[0]?.gain).toBeCloseTo(0.14);
    expect(swings[1]).toMatchObject({ from: 400, to: 500, where: "T2" });
  });
  it("ignores stretches inside the noise floor", () => {
    const swings = biggestSwings({ edges: [0, 100, 200], loss: [0.01, -0.015] }, corners);
    expect(swings).toHaveLength(0);
  });
  it("calls a stretch with no corner a straight", () => {
    const swings = biggestSwings({ edges: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], loss: [0, 0, 0, 0, 0, 0, 0, 0, 0.09, 0] }, corners);
    expect(swings[0]?.where).toBe("straight");
  });
});
