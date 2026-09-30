import { contrast, lapStyles, onGround } from "./colors";

describe("onGround", () => {
  it("darkens a pale team colour on a light ground until it is readable", () => {
    const adjusted = onGround("#f5f5a0", "light");
    expect(contrast(adjusted, "#f7f9fa")).toBeGreaterThanOrEqual(2.4);
  });
  it("leaves a readable colour alone", () => {
    expect(onGround("#ed1131", "light")).toBe("#ed1131");
  });
  it("falls back for a missing colour", () => {
    expect(onGround(null, "dark")).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("lapStyles", () => {
  it("keeps the team colour for teammates and dashes the second", () => {
    const styles = lapStyles(
      [
        { color: "#ed1131", team: "Ferrari" },
        { color: "#ed1131", team: "Ferrari" },
        { color: "#00d7b6", team: "Mercedes" },
      ],
      "light",
    );
    expect(styles.map((s) => s.dash)).toEqual([false, true, false]);
    expect(styles[0]?.color).toBe(styles[1]?.color);
  });
});
