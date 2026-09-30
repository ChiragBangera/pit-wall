import type { DuelLap, DuelAnalysis } from "@/lib/types";

/** Everything about the two laps that could make a comparison unfair, stated plainly. */
export function LapContext({ laps, analysis }: { laps: DuelLap[]; analysis: DuelAnalysis }) {
  const { like_for_like: fair, reasons } = analysis.context;
  return (
    <div className="space-y-3 text-[13px]">
      <p className={fair ? "text-good" : "text-warn"}>
        <span aria-hidden className="mr-1.5 inline-block align-[-2px]">
          <svg width="14" height="14" viewBox="0 0 14 14">
            {fair ? <path d="M2.5 7.5 6 11 11.5 3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M7 2.5v6M7 11v.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
          </svg>
        </span>
        {fair ? "Like for like: same tyre compound and similar tyre age, same track conditions." : `Not like for like: ${reasons.join("; ")}. Written explanations are off.`}
      </p>
      <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1">
        <dt />
        {laps.slice(0, 2).map((l) => (
          <dd key={l.ref} className="font-semibold">{l.label}</dd>
        ))}
        <dt className="text-ink-2">Tyre</dt>
        {laps.slice(0, 2).map((l) => (
          <dd key={l.ref}>{l.compound ? `${l.compound.toLowerCase()}, ${l.tyre_life ?? "?"} laps old` : "unknown"}</dd>
        ))}
        <dt className="text-ink-2">Lap</dt>
        {laps.slice(0, 2).map((l) => (
          <dd key={l.ref}>{`${l.session} lap ${l.lap}`}</dd>
        ))}
        <dt className="text-ink-2">Track</dt>
        {laps.slice(0, 2).map((l) => (
          <dd key={l.ref}>{l.weather ? `${l.weather.track.toFixed(0)}°C, air ${l.weather.air.toFixed(0)}°C${l.weather.rain ? ", rain" : ""}` : "no weather"}</dd>
        ))}
      </dl>
      <p className="text-ink-2">
        2026 cars deploy and harvest electrical energy differently from lap to lap, and that shows up on straights and corner exits. A gap there can be energy management rather than the car or the driver.
      </p>
    </div>
  );
}
