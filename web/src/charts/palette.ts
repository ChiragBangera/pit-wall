/** Chart chrome colours, read from the CSS tokens so charts follow the theme. */
export interface ChartPalette {
  ink: string;
  ink2: string;
  ink3: string;
  rule: string;
  sheet: string;
  font: string;
  /** Colours for the four kinds of stretch: straights, slow, medium and fast corners. */
  stretch: string[];
}

/** Call after the theme is applied; callers key their memo on the theme so this re-reads on change. */
export function readPalette(): ChartPalette {
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  return {
    ink: get("--ink", "#16212c"),
    ink2: get("--ink-2", "#51606f"),
    ink3: get("--ink-3", "#7d8b99"),
    rule: get("--rule", "#d0d8df"),
    sheet: get("--sheet", "#f7f9fa"),
    font: '"Archivo Variable", system-ui, sans-serif',
    stretch: [get("--viz-1", "#2a78d6"), get("--viz-2", "#eb6834"), get("--viz-3", "#1baf7a"), get("--viz-4", "#eda100")],
  };
}
