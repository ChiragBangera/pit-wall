import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { sessionLapsQuery, sessionMetaQuery } from "@/lib/api";
import { formatLapTime } from "@/lib/format";
import type { LapRow, SessionCode } from "@/lib/types";

interface LapPickerProps {
  year: number;
  round: number;
  /** Sessions of this weekend that have been prepared. */
  sessions: { code: SessionCode; name: string }[];
  value: string; // code:driver:lap
  swatch: string;
  dashed: boolean;
  label: string;
  onChange: (ref: string) => void;
}

const selectClass =
  "h-9 rounded-md border border-rule-strong bg-sheet px-2 text-[13px] text-ink outline-offset-2 hover:border-ink-3";

export function parseRef(ref: string): { code: SessionCode; driver: string; lap: number } | null {
  const [code, driver, lap] = ref.split(":");
  if (!code || !driver || !lap) return null;
  return { code: code as SessionCode, driver, lap: Number(lap) };
}

const fastestOf = (laps: LapRow[]) =>
  laps.filter((l) => l.comparable && l.lap_time != null).sort((a, b) => (a.lap_time ?? 0) - (b.lap_time ?? 0))[0];

/** Session, driver and lap for one side of a duel. Each side can come from a different session. */
export function LapPicker({ year, round, sessions, value, swatch, dashed, label, onChange }: LapPickerProps) {
  const current = parseRef(value);
  const code = current?.code ?? sessions[0]?.code ?? "Q";
  const meta = useQuery(sessionMetaQuery(year, round, code));
  const laps = useQuery(sessionLapsQuery(year, round, code));

  const drivers = meta.data?.drivers ?? [];
  const driverLaps = useMemo(
    () => (laps.data ?? []).filter((l) => l.driver === current?.driver && l.comparable).sort((a, b) => a.lap - b.lap),
    [laps.data, current?.driver],
  );
  const fastest = useMemo(() => fastestOf(driverLaps), [driverLaps]);

  const pickDriver = (abbr: string) => {
    const best = fastestOf((laps.data ?? []).filter((l) => l.driver === abbr));
    if (best) onChange(`${code}:${abbr}:${best.lap}`);
  };
  const pickSession = (next: SessionCode) => {
    // Keep the same driver if they ran in the other session, otherwise start from its quickest lap.
    // The laps of the new session load on demand, so fall back to its first classified driver.
    onChange(`${next}:${current?.driver ?? ""}:`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span aria-hidden className="inline-block w-7 shrink-0" style={{ borderTop: `3px ${dashed ? "dashed" : "solid"} ${swatch}` }} />
      {sessions.length > 1 ? (
        <>
          <label className="sr-only" htmlFor={`${label}-session`}>{`${label} session`}</label>
          <select id={`${label}-session`} className={selectClass} value={code} onChange={(e) => pickSession(e.target.value as SessionCode)}>
            {sessions.map((s) => (
              <option key={s.code} value={s.code}>{s.name}</option>
            ))}
          </select>
        </>
      ) : null}
      <label className="sr-only" htmlFor={`${label}-driver`}>{`${label} driver`}</label>
      <select id={`${label}-driver`} className={selectClass} value={current?.driver ?? ""} onChange={(e) => pickDriver(e.target.value)}>
        {drivers.map((d) => (
          <option key={d.abbr} value={d.abbr}>{`${d.abbr} ${d.name}`}</option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`${label}-lap`}>{`${label} lap`}</label>
      <select id={`${label}-lap`} className={selectClass} value={current?.lap ?? ""} onChange={(e) => onChange(`${code}:${current?.driver}:${e.target.value}`)}>
        {driverLaps.map((l) => (
          <option key={l.lap} value={l.lap}>{`L${l.lap}  ${formatLapTime(l.lap_time)}  ${l.compound ? l.compound[0] : ""}${l.tyre_life != null ? l.tyre_life : ""}${l === fastest ? "  fastest" : ""}`}</option>
        ))}
      </select>
    </div>
  );
}
