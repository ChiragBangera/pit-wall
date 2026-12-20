import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { sessionLapsQuery, sessionMetaQuery } from "@/lib/api";
import { formatLapTime } from "@/lib/format";
import { inks, lapRef, orderedLaps } from "@/lib/telemetry";
import type { SessionCode } from "@/lib/types";

interface Props {
  year: number;
  round: number;
  index: number;
  sessions: { code: SessionCode; name: string }[];
  value: string;
  onChange: (ref: string) => void;
}

export function LapPicker({ year, round, index, sessions, value, onChange }: Props) {
  const [session, abbr, number] = value.split(":");
  const code = session as SessionCode;
  const meta = useQuery(sessionMetaQuery(year, round, code));
  const rows = useQuery(sessionLapsQuery(year, round, code));
  const drivers = meta.data?.drivers ?? [];
  const ranked = orderedLaps(rows.data ?? []);
  const driver = drivers.find((d) => d.abbr === abbr);
  const laps = ranked.filter((l) => l.driver === abbr);
  const lap = laps.find((l) => l.lap === Number(number));
  const label = index === 0 ? "First" : "Second";
  const swatch = inks[index];
  return (
    <div className="driver" role="group" aria-label={label + " lap"}>
      <span className="stripe" style={{ background: swatch }} />
      <div className="driver-main">
        <label className="driver-name">
          {driver?.name ?? abbr}
          <ChevronDown size={16} />
          <select
            aria-label={label + " driver"}
            value={abbr}
            onChange={(e) => {
              const pick = ranked.find((l) => l.driver === e.target.value);
              if (pick) onChange(lapRef(code, pick));
            }}
          >
            {drivers.map((d) => {
              const best = ranked.find((l) => l.driver === d.abbr);
              return (
                <option key={d.abbr} value={d.abbr} disabled={!best}>
                  {d.abbr} · {d.name} · {best ? formatLapTime(best.lap_time) : "No verified lap"}
                </option>
              );
            })}
          </select>
        </label>
        <div className="driver-sub">
          {driver?.team} <span>#{driver?.number}</span>
        </div>
      </div>
      <div className="lap-choices">
        <label>
          {code}
          <ChevronDown size={12} />
          <select
            aria-label={label + " session"}
            value={code}
            onChange={(e) => onChange(`${e.target.value}:${abbr}:`)}
          >
            {sessions.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Lap {number}
          <ChevronDown size={12} />
          <select
            aria-label={label + " lap"}
            value={number}
            onChange={(e) => onChange(`${code}:${abbr}:${e.target.value}`)}
          >
            {laps
              .toSorted((a, b) => a.lap - b.lap)
              .map((l) => (
                <option key={l.lap} value={l.lap}>
                  L{l.lap} · {formatLapTime(l.lap_time)} · {l.compound ?? "?"} {l.tyre_life ?? ""}
                  {l === laps[0] ? " · fastest" : ""}
                  {l.clean ? "" : " · flags"}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="driver-time">
        <b style={{ color: swatch }}>{formatLapTime(lap?.lap_time)}</b>
        <div>
          {lap === laps[0] && lap ? "Fastest" : "Selected"}{" "}
          <span
            className="tyre"
            data-tyre={lap?.compound}
            title={`${lap?.compound ?? "Unknown"} · ${lap?.tyre_life ?? "?"} laps old`}
          >
            {lap?.compound?.[0] ?? "?"}
          </span>
        </div>
      </div>
    </div>
  );
}
