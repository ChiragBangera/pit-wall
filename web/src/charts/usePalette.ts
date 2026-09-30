import { useMemo } from "react";
import { useTheme } from "@/lib/theme";
import { readPalette, type ChartPalette } from "./palette";

/** The chart palette, read again when the theme changes; null until `ready` (the charts' data has arrived). */
export function usePalette(ready: boolean): ChartPalette | null {
  const theme = useTheme();
  // readPalette reads CSS variables, which the theme changes, so the theme has to key the memo
  // even though the callback never mentions it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (ready ? readPalette() : null), [ready, theme]);
}
