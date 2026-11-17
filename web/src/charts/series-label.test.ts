import { describe, expect, it } from "vitest";
import { contrast } from "@/lib/colors";
import type { ChartPalette } from "./palette";
import { endLabel, endLabelSeries, lastPoint, tooltipName } from "./series-label";

const pal: ChartPalette = {
  ink: "#16212c",
  ink2: "#44525f",
  ink3: "#5a6876",
  rule: "#d0d8df",
  sheet: "#f7f9fa",
  font: "Archivo",
  stretch: [],
};
const MERCEDES_TEAL = "#00d7b6";

describe("series labels", () => {
  it("write the name in ink and keep the team colour for the mark", () => {
    const label = endLabel("ANT", MERCEDES_TEAL, pal);
    expect(label.formatter()).toBe("{mark|}{name|ANT}");
    expect(label.rich.mark.backgroundColor).toBe(MERCEDES_TEAL);
    expect(label.rich.name.color).toBe(pal.ink);
    // The point of the change: the team colour itself is unreadable as text on the chart surface.
    expect(contrast(MERCEDES_TEAL, pal.sheet)).toBeLessThan(4.5);
    expect(contrast(label.rich.name.color, pal.sheet)).toBeGreaterThanOrEqual(4.5);
  });

  it("mute the name of a line that is not being followed", () => {
    expect(endLabel("ALO", "#229971", pal, { muted: true }).rich.name.color).toBe(pal.ink3);
  });

  it("escape names in tooltips and draw the mark dashed for a team's second car", () => {
    const html = tooltipName("<b>X</b>", MERCEDES_TEAL, true);
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
    expect(html).toContain(`2px dashed ${MERCEDES_TEAL}`);
    expect(html).not.toContain(`color:${MERCEDES_TEAL}`);
  });

  it("put line names on their own layer, pinned where they are so ECharts can spread them apart", () => {
    const layer = endLabelSeries([{ name: "RUS", x: 51, y: 0, color: MERCEDES_TEAL }], pal);
    expect(layer.z).toBeGreaterThan(6); // above the pit-stop rings (z 6)
    expect(layer.data[0]?.label.position).toBe("right");
    expect(layer.labelLayout({ labelRect: { x: 100, y: 40, height: 16 } })).toEqual({
      x: 100,
      y: 48,
      align: "left",
      verticalAlign: "middle",
      moveOverlap: "shiftY",
    });
  });

  it("find the last real value of a line", () => {
    expect(lastPoint([[1, 3], [2, 5], [3, null], [4, undefined]])).toEqual([2, 5]);
    expect(lastPoint([[1, null]])).toBeNull();
    expect(lastPoint([[1, Number.NaN], [2, 0]])).toEqual([2, 0]);
  });
});
