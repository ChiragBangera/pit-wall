import { useQuery } from "@tanstack/react-query";
import { ScrollX } from "@/components/ScrollX";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { AnatomyMap, type Layer } from "@/components/AnatomyMap";
import { CoverageNotice } from "@/components/CoverageNotice";
import { PageNav } from "@/components/PageNav";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading } from "@/components/Status";
import { trackQuery } from "@/lib/api";
import { formatLapTime } from "@/lib/format";
import { sequential } from "@/lib/ramp";
import { useTheme } from "@/lib/theme";
import type { SessionCode } from "@/lib/types";

const YEAR = 2026;

const LAYERS: { key: Layer; label: string; unit: string; note: string }[] = [
  { key: "speed", label: "Speed", unit: "km/h", note: "Median speed of the verified laps at each point." },
  { key: "gear", label: "Gear", unit: "", note: "Median gear selected." },
  { key: "braking", label: "Braking", unit: "% of laps", note: "Share of laps with the brake on at each point: where the braking zones really are." },
  { key: "throttle", label: "Throttle", unit: "%", note: "Median throttle position." },
];

const num = (v: number | null | undefined, digits = 0) => (v == null ? "–" : v.toFixed(digits));

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-[12px] text-ink-2">{label}</dt>
      <dd className="condensed mt-0.5 text-[26px] font-bold leading-none">{value}</dd>
      {note ? <dd className="mt-1 text-[12px] text-ink-2">{note}</dd> : null}
    </div>
  );
}

export function TrackPage() {
  const { round: roundParam, session: sessionParam } = useParams();
  const round = Number(roundParam);
  const [params, setParams] = useSearchParams();
  const requested = (params.get("basis") as SessionCode | null) ?? (sessionParam as SessionCode);
  const theme = useTheme();
  const track = useQuery(trackQuery(YEAR, round, requested));
  const [layer, setLayer] = useState<Layer>("speed");
  const [active, setActive] = useState<number | null>(null);
  const data = track.data;

  const values = useMemo(() => {
    const p = data?.profile;
    if (!p) return [];
    return layer === "speed" ? p.speed : layer === "gear" ? p.gear : layer === "braking" ? p.brake.map((v) => v * 100) : p.throttle;
  }, [data, layer]);
  const range = useMemo<[number, number]>(() => {
    if (!values.length) return [0, 1];
    const lo = layer === "speed" ? Math.floor(Math.min(...values) / 10) * 10 : layer === "gear" ? 1 : 0;
    const hi = layer === "speed" ? Math.ceil(Math.max(...values) / 10) * 10 : layer === "gear" ? 8 : 100;
    return [lo, hi];
  }, [values, layer]);

  if (track.isPending) return <Loading what="circuit" />;
  if (track.error || !data) return <QueryProblem error={track.error} missing={{ title: "This circuit has not been prepared yet", hint: `Run "npm run sync -- ${round}" in the project folder, then reload.` }} />;

  const f = data.facts;
  const activeRow = data.table.find((r) => r.window === active) ?? null;
  const separators = [...data.table].filter((r) => r.spread != null).sort((a, b) => (b.spread ?? 0) - (a.spread ?? 0)).slice(0, 4);
  const maxSpread = Math.max(0.05, ...data.table.map((r) => r.spread ?? 0));
  const layerInfo = LAYERS.find((l) => l.key === layer)!;
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => sequential(layer === "braking" ? "orange" : "blue", t, theme));

  return (
    <div className="mx-auto max-w-[1300px]">
      <h1 className="text-[26px]">{`${data.event.location} circuit`}</h1>
      <p className="mt-1 max-w-[75ch] text-[13px] text-ink-2">
        {`${data.event.name}. Everything here comes from the verified laps of ${data.session === "Q" ? "qualifying" : `session ${data.session}`}; the circuit is cut into the same stretches for every lap.`}
      </p>
      <CoverageNotice coverage={data.coverage} />
      {data.sessions.length > 1 ? (
        <div role="group" aria-label="Session used" className="mt-3 inline-flex gap-1 text-[13px]">
          {data.sessions.map((s) => (
            <button key={s} type="button" aria-pressed={s === data.session} onClick={() => setParams({ basis: s })} className={`h-8 rounded-md px-3 ${s === data.session ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}>
              {s}
            </button>
          ))}
        </div>
      ) : null}

      <PageNav items={[{ id: "map", label: "Map" }, { id: "asks", label: "What it asks of a car" }, { id: "table", label: "Stretch by stretch" }]} />
      <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Lap length (racing line)" value={`${(f.length_m / 1000).toFixed(2)} km`} />
        <Fact label="Corners that need braking" value={`${f.corners}`} note="Flat-out kinks are not counted" />
        <Fact label="Full throttle" value={`${num((f.full_throttle_share ?? 0) * 100)}%`} note="of lap time" />
        <Fact label="Braking" value={`${num((f.braking_share ?? 0) * 100)}%`} note="of lap time" />
        <Fact label="Top speed" value={`${num(f.top_speed)} km/h`} />
        <Fact label="Gear changes" value={`${num(f.gear_changes)}`} note="per lap" />
      </dl>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section id="map" data-section aria-label="Circuit map">
          <div role="group" aria-label="Map colouring" className="mb-3 inline-flex rounded-md border border-rule-strong p-0.5 text-[13px]">
            {LAYERS.map((l) => (
              <button key={l.key} type="button" aria-pressed={layer === l.key} onClick={() => setLayer(l.key)} className={`h-8 rounded px-3 ${layer === l.key ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}>
                {l.label}
              </button>
            ))}
          </div>
          <div className="bg-sheet p-4">
            {data.profile ? (
              <AnatomyMap
                outline={data.outline}
                rotation={data.rotation}
                corners={data.corners}
                values={values}
                layer={layer}
                range={range}
                theme={theme}
                highlight={activeRow ? { start: activeRow.start, end: activeRow.end } : null}
                sectorLines={data.sector_lines}
                label={`${data.event.location} circuit coloured by ${layerInfo.label.toLowerCase()}`}
              />
            ) : null}
            <div className="mt-3 flex items-center gap-3 text-[12px] text-ink-2">
              <span>{range[0]}</span>
              <span aria-hidden className="h-2 flex-1 max-w-[220px] rounded-sm" style={{ background: `linear-gradient(to right, ${stops.join(", ")})` }} />
              <span>{`${range[1]} ${layerInfo.unit}`}</span>
            </div>
            <p className="mt-2 text-[12px] text-ink-2">{layerInfo.note} Corner numbers are the circuit's own; S2 and S3 mark the sector lines.</p>
          </div>
        </section>

        <section id="asks" data-section aria-label="What the circuit asks">
          <h2 className="text-[18px]">What this circuit asks of a car</h2>
          <ul className="mt-3 space-y-2 text-[14px]">
            {f.longest_straight ? <li>{`The longest straight is ${f.longest_straight.name}, ${num(f.longest_straight.length)} m.`}</li> : null}
            {f.slowest_corner ? <li>{`Slowest corner: ${f.slowest_corner.name}, about ${num(f.slowest_corner.speed)} km/h at the apex.`}</li> : null}
            {f.fastest_corner ? <li>{`Fastest braking corner: ${f.fastest_corner.name}, about ${num(f.fastest_corner.speed)} km/h.`}</li> : null}
            {f.best_lap ? <li>{`Fastest verified lap in this session: ${formatLapTime(f.best_lap)}, an average of ${num(f.average_speed)} km/h.`}</li> : null}
          </ul>
          <h2 className="mt-8 text-[18px]">Where the cars differ most</h2>
          <p className="mt-1 mb-3 text-[12px] text-ink-2">{`Spread between the 10th and 90th percentile of ${data.teams_compared} teams' quickest laps through each stretch.`}</p>
          <ul className="space-y-2.5">
            {separators.map((r) => (
              <li key={r.window} className="text-[13px]" onMouseEnter={() => setActive(r.window)} onMouseLeave={() => setActive(null)}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{r.name}</span>
                  <span className="text-ink-2">{`quickest: ${r.best_team}`}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="relative block h-2 flex-1 bg-rule" aria-hidden><span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${((r.spread ?? 0) / maxSpread) * 100}%` }} /></span>
                  <span className="min-w-[6ch] text-right font-semibold">{`${(r.spread ?? 0).toFixed(3)} s`}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section id="table" data-section className="mt-10" aria-label="Corner by corner">
        <h2 className="text-[18px]">Stretch by stretch</h2>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">
          Typical values from the session's verified laps. Brake point is distance before the slowest point; deceleration is the average over the braking zone only, because the data cannot show the peak.
        </p>
        <ScrollX label="Stretch by stretch table, scrolls sideways">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <caption className="sr-only">Typical values for every stretch of the circuit</caption>
            <thead>
              <tr className="border-b border-rule-strong text-left text-ink-2">
                {["Stretch", "Type", "Length, m", "Slowest speed, km/h", "Brake point, m", "Braking, s", "Average braking, g", "Full throttle after apex, m", "Time, s", "Team spread, s", "Quickest"].map((h) => (
                  <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.table.map((r) => {
                const corner = r.kind === "corner";
                return (
                  <tr
                    key={r.window}
                    tabIndex={0}
                    onMouseEnter={() => setActive(r.window)}
                    onMouseLeave={() => setActive(null)}
                    onFocus={() => setActive(r.window)}
                    onBlur={() => setActive(null)}
                    className={`border-b border-rule outline-offset-[-2px] ${active === r.window ? "bg-sheet" : ""} ${corner ? "" : "text-ink-2"}`}
                  >
                    <th scope="row" className={`py-2 pr-3 text-left ${corner ? "font-semibold text-ink" : "font-normal"}`}>{r.name}</th>
                    <td className="py-2 pr-3">{corner ? r.class : "straight"}</td>
                    <td className="py-2 pr-3">{num(r.length)}</td>
                    <td className="py-2 pr-3">{corner ? num(r.v_min) : r.v_max != null ? `${num(r.v_max)} top` : "–"}</td>
                    <td className="py-2 pr-3">{corner ? num(r.brake_point_m) : "–"}</td>
                    <td className="py-2 pr-3">{corner ? num(r.brake_time, 1) : "–"}</td>
                    <td className="py-2 pr-3">{corner && r.decel_ms2 != null ? (r.decel_ms2 / 9.81).toFixed(1) : "–"}</td>
                    <td className="py-2 pr-3">{corner ? num(r.full_m) : "–"}</td>
                    <td className="py-2 pr-3">{num(r.time, 2)}</td>
                    <td className="py-2 pr-3">{r.spread != null ? r.spread.toFixed(3) : "–"}</td>
                    <td className="py-2">{r.best_team ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollX>
      </section>
    </div>
  );
}
