import { formatDelta, formatLapAxis, formatLapTime, formatMetres, formatSpeed } from "./format";

describe("formatLapTime", () => {
  it("formats minutes, seconds and milliseconds", () => {
    expect(formatLapTime(102.526)).toBe("1:42.526");
    expect(formatLapTime(61.005)).toBe("1:01.005");
  });
  it("formats sub-minute times and missing values", () => {
    expect(formatLapTime(23.4)).toBe("23.400");
    expect(formatLapTime(null)).toBe("–");
    expect(formatLapTime(NaN)).toBe("–");
  });
});

describe("formatDelta", () => {
  it("always shows a sign, with a true minus", () => {
    expect(formatDelta(0.8371)).toBe("+0.837");
    expect(formatDelta(-0.12)).toBe("−0.120");
  });
  it("does not show a sign for zero", () => {
    expect(formatDelta(0)).toBe("0.000");
    expect(formatDelta(-0.0004)).toBe("0.000");
  });
});

describe("other formatters", () => {
  it("rounds speeds and distances", () => {
    expect(formatSpeed(331.4)).toBe("331");
    expect(formatMetres(1508.5)).toBe("1509 m");
    expect(formatSpeed(undefined)).toBe("–");
  });
});

describe("formatLapAxis", () => {
  it("drops milliseconds for axis ticks", () => {
    expect(formatLapAxis(106)).toBe("1:46");
    expect(formatLapAxis(120)).toBe("2:00");
    expect(formatLapAxis(45)).toBe("45");
  });
});
