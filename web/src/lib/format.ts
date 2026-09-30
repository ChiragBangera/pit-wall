/** Formatting helpers. Every number on screen goes through one of these. */

export function formatLapTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  const whole = rest.toFixed(3).padStart(6, "0");
  return minutes > 0 ? `${minutes}:${whole}` : rest.toFixed(3);
}

/** Signed seconds with an explicit sign, e.g. +0.837 / −0.120. Uses a true minus sign. */
export function formatDelta(seconds: number | null | undefined, digits = 3): string {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const rounded = Number(seconds.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(digits)}`;
}

export function formatSpeed(kph: number | null | undefined): string {
  return kph == null || !Number.isFinite(kph) ? "–" : `${Math.round(kph)}`;
}

export function formatMetres(m: number | null | undefined): string {
  return m == null || !Number.isFinite(m) ? "–" : `${Math.round(m)} m`;
}

/** Lap time for an axis tick: minutes and whole seconds, no milliseconds. */
export function formatLapAxis(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return minutes > 0 ? `${minutes}:${String(rest).padStart(2, "0")}` : `${rest}`;
}
