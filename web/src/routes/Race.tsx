import { useQuery } from "@tanstack/react-query";
import { ScrollX } from "@/components/ScrollX";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Chart } from "@/charts/Chart";
import { readPalette } from "@/charts/palette";
import { buildGapChart, buildLapChart, buildLapTimesOption } from "@/charts/race-options";
import { ChartTable } from "@/components/ChartTable";
import { DriverChips } from "@/components/DriverChips";
import { PageNav } from "@/components/PageNav";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading } from "@/components/Status";
import { StrategyStrip } from "@/components/StrategyStrip";
import { raceQuery } from "@/lib/api";
import { onGround } from "@/lib/colors";
import { formatDelta, formatLapTime } from "@/lib/format";
import { compoundOf, finishingOrder, groupLaps, isRepresentative } from "@/lib/race";
import { useTheme } from "@/lib/theme";
import type { Degradation, PitStop, RaceResponse, SessionCode } from "@/lib/types";
import { useElementWidth } from "@/lib/use-element-width";

const YEAR = 2026;

function TyreChip({ compound }: { compound: string | null }) {
  const c = compoundOf(compound);
  return (
    <span className="inline-flex items-center gap-1" title={c.label}>
      <span aria-hidden className="inline-block size-3.5 rounded-full border border-ink-3" style={{ background: c.fill }} />
      <span className="sr-only">{c.label}</span>
      <span aria-hidden className="text-[12px] font-semibold">{c.letter}</span>
    </span>
  );
}

function PaceBars({ race, theme }: { race: RaceResponse; theme: ReturnType<typeof useTheme> }) {
  const rows = race.pace;
  const best = rows[0]?.median_fuel_corrected ?? 0;
  const max = Math.max(0.2, ...rows.map((r) => r.median_fuel_corrected - best));
  const color = (abbr: string) => onGround(race.drivers.find((d) => d.abbr === abbr)?.color, theme);
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => {
        const gap = r.median_fuel_corrected - best;
        return (
          <li key={r.driver} className="grid grid-cols-[40px_1fr_64px] items-center gap-2 text-[13px]">
            <span className="font-semibold">{r.driver}</span>
            <span className="relative block h-2.5 bg-rule" aria-hidden>
              <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max((gap / max) * 100, 1.5)}%`, background: color(r.driver) }} />
            </span>
            <span className="text-right" style={{ fontVariantNumeric: "tabular-nums" }}>{gap === 0 ? formatLapTime(r.median_fuel_corrected) : formatDelta(gap, 2)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function DegradationTable({ rows, theme }: { rows: Degradation[]; theme: ReturnType<typeof useTheme> }) {
  const usable = rows.filter((r) => r.slope != null);
  const scale = 0.25;
  return (
    <ScrollX label="Tyre wear by stint, scrolls sideways">
      <table className="w-full min-w-[620px] border-collapse text-[13px]">
        <caption className="sr-only">Tyre wear per lap for each long stint</caption>
        <thead>
          <tr className="border-b border-rule-strong text-left text-ink-2">
            <th scope="col" className="py-2 pr-3 font-medium">Driver</th>
            <th scope="col" className="py-2 pr-3 font-medium">Tyre</th>
            <th scope="col" className="py-2 pr-3 font-medium">Clean laps</th>
            <th scope="col" className="py-2 pr-3 font-medium">Wear, s per lap (fuel-corrected)</th>
            <th scope="col" className="py-2 pr-3 font-medium">Raw slope</th>
            <th scope="col" className="py-2 font-medium">Confidence</th>
          </tr>
        </thead>
        <tbody>
          {usable.map((r) => {
            const c = r.slope_fuel_corrected ?? 0;
            const lo = (r.slope_low ?? 0) + (c - (r.slope ?? 0));
            const hi = (r.slope_high ?? 0) + (c - (r.slope ?? 0));
            const pos = (v: number) => 50 + Math.max(-1, Math.min(1, v / scale)) * 50;
            const low = r.n_clean < 12 || hi - lo > 0.15;
            return (
              <tr key={`${r.driver}${r.stint}`} className="border-b border-rule">
                <th scope="row" className="py-2 pr-3 text-left font-semibold">{r.driver}</th>
                <td className="py-2 pr-3"><TyreChip compound={r.compound} /></td>
                <td className="py-2 pr-3">{r.n_clean}</td>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-3">
                    <svg width="160" height="18" viewBox="0 0 160 18" role="img" aria-label={`Wear ${formatDelta(c, 3)} seconds per lap, range ${formatDelta(lo, 3)} to ${formatDelta(hi, 3)}`}>
                      <line x1="80" x2="80" y1="1" y2="17" stroke="var(--rule-strong)" />
                      <line x1={pos(lo) * 1.6} x2={pos(hi) * 1.6} y1="9" y2="9" stroke="var(--ink-3)" strokeWidth="2" />
                      <circle cx={pos(c) * 1.6} cy="9" r="5" fill={compoundOf(r.compound).fill} stroke="var(--ink-3)" strokeWidth="1" />
                    </svg>
                    <span className="min-w-[6ch] font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>{formatDelta(c, 3)}</span>
                  </span>
                </td>
                <td className="py-2 pr-3 text-ink-2">{formatDelta(r.slope, 3)}</td>
                <td className={`py-2 ${low ? "text-warn" : "text-good"}`}>{low ? "Low: short stint or wide range" : "Good"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="sr-only">{theme}</p>
    </ScrollX>
  );
}

function PitTable({ pits, totalLaps }: { pits: PitStop[]; totalLaps: number }) {
  const rows = [...pits].sort((a, b) => a.lap - b.lap || a.driver.localeCompare(b.driver));
  return (
    <ScrollX label="Pit stops, scrolls sideways">
      <table className="w-full min-w-[560px] border-collapse text-[13px]">
        <caption className="sr-only">Pit stops</caption>
        <thead>
          <tr className="border-b border-rule-strong text-left text-ink-2">
            <th scope="col" className="py-2 pr-3 font-medium">Lap</th>
            <th scope="col" className="py-2 pr-3 font-medium">Driver</th>
            <th scope="col" className="py-2 pr-3 font-medium">Tyres</th>
            <th scope="col" className="py-2 pr-3 font-medium">Pit lane, s</th>
            <th scope="col" className="py-2 pr-3 font-medium" title="Only published for some stops">Stationary, s</th>
            <th scope="col" className="py-2 pr-3 font-medium">Position</th>
            <th scope="col" className="py-2 font-medium">Note</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={`${p.driver}${p.lap}`} className="border-b border-rule">
              <td className="py-2 pr-3">{p.lap}</td>
              <th scope="row" className="py-2 pr-3 text-left font-semibold">{p.driver}</th>
              <td className="py-2 pr-3">
                <span className="inline-flex items-center gap-1.5"><TyreChip compound={p.compound_from} />{p.compound_to ? <><span aria-hidden className="text-ink-3">to</span><TyreChip compound={p.compound_to} /></> : <span className="text-ink-3">retired</span>}</span>
              </td>
              <td className="py-2 pr-3">{p.pit_lane_time != null ? p.pit_lane_time.toFixed(1) : "–"}</td>
              <td className="py-2 pr-3">{p.stationary != null ? p.stationary.toFixed(1) : "–"}</td>
              <td className="py-2 pr-3">{p.position_before ?? "–"} to {p.position_after ?? "–"}</td>
              <td className="py-2 text-ink-2">{p.under_neutralisation ? "Under Safety Car or flag" : p.lap >= totalLaps ? "" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollX>
  );
}

export function RacePage() {
  const { round: roundParam, session: sessionParam } = useParams();
  const round = Number(roundParam);
  const code = sessionParam as SessionCode;
  const [params, setParams] = useSearchParams();
  const theme = useTheme();
  const race = useQuery(raceQuery(YEAR, round, code));
  const [showAll, setShowAll] = useState(false);
  const [lapBox, lapWidth] = useElementWidth<HTMLDivElement>();
  const [stripBox, stripWidth] = useElementWidth<HTMLDivElement>();
  const data = race.data;

  const groups = useMemo(() => (data ? groupLaps(data.laps) : null), [data]);
  const order = useMemo(() => (data ? finishingOrder(data) : []), [data]);
  const selected = useMemo(() => {
    const fromUrl = (params.get("drivers") ?? "").split(",").filter(Boolean);
    return fromUrl.length ? fromUrl : order.slice(0, 4);
  }, [params, order]);
  const toggle = (abbr: string) => {
    const next = selected.includes(abbr) ? selected.filter((d) => d !== abbr) : [...selected, abbr];
    setParams({ drivers: next.join(",") }, { replace: true });
  };

  const pal = useMemo(() => (data ? readPalette() : null), [data, theme]); // eslint-disable-line react-hooks/exhaustive-deps
  const lapChart = useMemo(() => (data && groups && pal && lapWidth > 0 ? buildLapChart(data, groups, params.get("drivers") ? selected : [], pal, theme, lapWidth) : null), [data, groups, pal, theme, lapWidth, selected, params]);
  const gapChart = useMemo(() => (data && groups && pal ? buildGapChart(data, groups, selected.slice(0, 8), pal, theme) : null), [data, groups, pal, theme, selected]);
  const yRange = useMemo<[number, number]>(() => {
    if (!data || !groups) return [100, 120];
    const times = selected.flatMap((d) => (groups.get(d) ?? []).filter(isRepresentative).map((p) => p.lap_time as number));
    if (!times.length) return [100, 120];
    const sorted = [...times].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] ?? 110;
    return [Math.floor((sorted[0] ?? med) - 0.5), Math.ceil(med * 1.06)];
  }, [data, groups, selected]);

  if (race.isPending) return <Loading what="race data" />;
  if (race.error || !data || !groups || !pal) {
    return <QueryProblem error={race.error} missing={{ title: "Race data is not ready for this session", hint: `Run "npm run sync -- ${round} --sessions ${code}" in the project folder, then reload.` }} />;
  }

  const retirement = new Map<string, number>();
  for (const d of data.drivers) {
    const laps = groups.get(d.abbr) ?? [];
    const last = laps[laps.length - 1]?.lap ?? 0;
    if (last < data.total_laps - 1 && laps.length) retirement.set(d.abbr, last);
  }
  const winner = data.drivers.find((d) => d.position === 1);
  const overtakers = Object.entries(data.overtakes).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxOvertakes = overtakers[0]?.[1] ?? 1;
  const chipDrivers = order.map((abbr) => data.drivers.find((d) => d.abbr === abbr)!).filter(Boolean);
  const neutral = data.neutralisations.map((n) => `${n.kind === "RED" ? "Red flag" : n.kind} on laps ${n.start_lap}–${n.end_lap}`).join(", ");

  return (
    <div className="mx-auto max-w-[1300px]">
      <h1 className="text-[26px]">{data.session}</h1>
      <p className="mt-1 max-w-[75ch] text-[13px] text-ink-2">
        {`${data.event.name}, ${data.total_laps} laps. ${winner ? `${winner.name} won. ` : ""}${neutral ? `${neutral}. ` : "No neutralisations. "}${data.rainy ? "Rain affected the race, so tyre wear figures are withheld." : ""}`}
      </p>

      <PageNav items={[{ id: "pace", label: "Pace" }, { id: "strategy", label: "Strategy" }, { id: "lap-chart", label: "Lap chart" }, { id: "gap", label: "Gap to the leader" }, { id: "lap-times", label: "Lap times and tyres" }, { id: "tyre-wear", label: "Tyre wear" }, { id: "pit-stops", label: "Pit stops" }, { id: "overtakes", label: "Overtakes" }]} />

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <section id="pace" data-section aria-label="Race pace">
          <h2 className="text-[18px]">Race pace</h2>
          <p className="mt-1 mb-3 text-[12px] text-ink-2">{`Median clean lap, adjusted to the same fuel load (about ${data.fuel_effect_s_per_lap.toFixed(3)} s per lap of fuel burnt, an assumption). Gap to the quickest.`}</p>
          <PaceBars race={data} theme={theme} />
        </section>
        <section id="strategy" data-section aria-label="Tyre strategy">
          <h2 className="text-[18px]">Strategy</h2>
          <p className="mt-1 mb-3 text-[12px] text-ink-2">Tyre stints in finishing order. Black ticks are pit stops; shaded bands are neutralisations. S soft, M medium, H hard.</p>
          <div ref={stripBox} className="bg-sheet p-2">
            {stripWidth > 0 ? (
              <StrategyStrip order={order} stints={data.stints} pits={data.pit_stops} neutralisations={data.neutralisations} totalLaps={data.total_laps} retirement={retirement} width={Math.max(stripWidth - 16, 420)} />
            ) : null}
          </div>
        </section>
      </div>

      <section className="mt-10" aria-label="Drivers to follow">
        <h2 className="text-[18px]">Follow drivers</h2>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">The picks below highlight the lap chart and choose the drivers in the gap and lap-time charts.</p>
        <DriverChips drivers={chipDrivers} selected={selected} onToggle={toggle} theme={theme} label="Drivers" />
      </section>

      <section id="lap-chart" data-section className="mt-8" aria-label="Lap chart">
        <h2 className="text-[18px]">Lap chart</h2>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">Race position at the end of every lap. Rings mark pit stops; teammates share a colour and the second is dashed.</p>
        <div ref={lapBox} className="bg-sheet px-1 py-2">
          {lapChart ? <Chart option={lapChart.option} height={lapChart.height} label="Race position of every driver by lap" /> : null}
        </div>
        <ChartTable
          caption="Race position at the end of each lap for the drivers followed"
          head={["Lap", ...selected]}
          rows={Array.from({ length: data.total_laps }, (_, i) => [i + 1, ...selected.map((d) => { const p = groups.get(d)?.find((l) => l.lap === i + 1)?.position; return p == null ? null : `P${p}`; })])}
        />
      </section>

      <section id="gap" data-section className="mt-10" aria-label="Gap to the leader">
        <h2 className="text-[18px]">Gap to the leader</h2>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">Seconds behind the leader at the end of each lap, for the drivers followed above. Lines drop when a car is caught in traffic or pits, and bunch up under the Safety Car.</p>
        <div className="bg-sheet px-1 py-2">
          {gapChart ? <Chart option={gapChart.option} height={gapChart.height} label="Gap to the race leader by lap" /> : null}
        </div>
        <ChartTable
          caption="Gap to the race leader in seconds at the end of each lap for the drivers followed"
          head={["Lap", ...selected.slice(0, 8)]}
          rows={Array.from({ length: data.total_laps }, (_, i) => [i + 1, ...selected.slice(0, 8).map((d) => { const g = groups.get(d)?.find((l) => l.lap === i + 1)?.gap; return g == null ? null : g.toFixed(1); })])}
        />
      </section>

      <section id="lap-times" data-section className="mt-10" aria-label="Lap times and tyres">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[18px]">Lap times and tyres</h2>
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show Safety Car, pit and first laps
          </label>
        </div>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">Each dot is a lap in its tyre's colour. Lines join laps within a stint, so a slope is wear and a step at the start of a stint is a fresh set.</p>
        <div className="mb-3 flex flex-wrap gap-4 text-[12px] text-ink-2">
          {["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"].map((c) => (
            <span key={c} className="flex items-center gap-1.5"><TyreChip compound={c} />{compoundOf(c).label}</span>
          ))}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
          {selected.slice(0, 6).map((abbr) => {
            const built = buildLapTimesOption(data, abbr, groups.get(abbr) ?? [], yRange, showAll, pal);
            return (
              <div key={abbr} className="bg-sheet px-1 py-2">
                <Chart option={built.option} height={built.height} label={`Lap times and tyre compounds for ${abbr}`} />
              </div>
            );
          })}
        </div>
      </section>

      <section id="tyre-wear" data-section className="mt-10" aria-label="Tyre wear">
        <h2 className="text-[18px]">Tyre wear</h2>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">
          Seconds lost per lap as the tyres age, from clean green laps. A car also gets lighter and quicker as fuel burns, which hides wear, so the figure adds back an assumed fuel effect; raw slope is before that. Fuel and tyre age change together, so treat small numbers and short stints as unreliable.
        </p>
        <DegradationTable rows={data.degradation} theme={theme} />
      </section>

      <section id="pit-stops" data-section className="mt-10" aria-label="Pit stops">
        <h2 className="text-[18px]">Pit stops</h2>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">{`Pit-lane time is from timing for every stop. Stationary time is only published for some stops (${data.official_stops_published} in this race).`}</p>
        <PitTable pits={data.pit_stops} totalLaps={data.total_laps} />
      </section>

      <section id="overtakes" data-section className="mt-10 mb-10" aria-label="Overtakes">
        <h2 className="text-[18px]">Overtakes</h2>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">On-track passes counted in the official timing feed.</p>
        <ul className="max-w-md space-y-1.5">
          {overtakers.map(([driver, count]) => (
            <li key={driver} className="grid grid-cols-[40px_1fr_28px] items-center gap-2 text-[13px]">
              <span className="font-semibold">{driver}</span>
              <span className="relative block h-2.5 bg-rule" aria-hidden><span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${(count / maxOvertakes) * 100}%` }} /></span>
              <span className="text-right">{count}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
