import { escapeHtml } from "./escape";

describe("escapeHtml", () => {
  it("neutralises markup in names that come from upstream data", () => {
    expect(escapeHtml(`<img src=x onerror="alert(1)">`)).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(escapeHtml("Racing Bulls & Co")).toBe("Racing Bulls &amp; Co");
  });
  it("turns missing values into an empty string", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(12)).toBe("12");
  });
});
