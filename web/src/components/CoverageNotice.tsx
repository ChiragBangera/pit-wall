import type { Coverage } from "@/lib/types";

/** Says so when telemetry exists for only part of a session (the feed can have holes in position data). */
export function CoverageNotice({ coverage }: { coverage: Coverage | null | undefined }) {
  const aligned = coverage?.aligned_laps;
  const total = coverage?.timing_laps;
  if (!aligned || !total || aligned / total >= 0.8) return null;
  return (
    <p role="note" className="mt-4 max-w-[75ch] border-l-2 border-warn py-1 pl-3 text-[13px]">
      <span className="font-semibold text-warn">Partial telemetry.</span>{" "}
      {`Usable position data exists for ${aligned} of ${total} timed laps in this session, so what follows is based on those laps only. Lap times, stints and the race story use the full timing and are not affected.`}
    </p>
  );
}
