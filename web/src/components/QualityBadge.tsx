import type { DuelLap } from "@/lib/types";

/** Lap-alignment quality, always an icon plus a word (never colour alone). */
export function QualityBadge({ lap }: { lap: Pick<DuelLap, "quality" | "retime_residual_s"> }) {
  const verified = lap.quality === "good" || lap.quality === "ok";
  const text = lap.quality === "good" ? "Aligned" : lap.quality === "ok" ? "Aligned, ±0.3 s" : "Alignment unverified";
  const detail = lap.retime_residual_s != null ? `Telemetry timing was corrected by up to ${lap.retime_residual_s.toFixed(2)} s to match official sector times.` : "No official sector times to check against.";
  return (
    <span title={detail} className={`inline-flex items-center gap-1 text-[12px] ${verified ? "text-good" : "text-warn"}`}>
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12">
        {verified ? <path d="M2 6.5 5 9.5 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M6 2v5M6 9.4v.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
      </svg>
      {text}
    </span>
  );
}
