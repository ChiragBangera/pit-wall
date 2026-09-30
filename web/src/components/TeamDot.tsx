import { onGround } from "@/lib/colors";
import { useTheme } from "@/lib/theme";

/** A small round swatch in a team's colour, nudged where needed so it stays visible on the page. */
export function TeamDot({ color }: { color: string | null }) {
  const theme = useTheme();
  return <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: onGround(color, theme) }} />;
}
