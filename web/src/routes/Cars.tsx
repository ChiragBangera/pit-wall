import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { buildAccelOption, buildGapOption, buildTradeoffOption } from "@/charts/cars-options";
import { Chart } from "@/charts/Chart";
import { readPalette } from "@/charts/palette";
import { ChartTable } from "@/components/ChartTable";
import { CoverageNotice } from "@/components/CoverageNotice";
import { PageNav } from "@/components/PageNav";
import { MetricTable, type Column } from "@/components/MetricTable";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading } from "@/components/Status";
import { carsQuery } from "@/lib/api";
import { formatDelta } from "@/lib/format";
import { onGround } from "@/lib/colors";
import { useTheme } from "@/lib/theme";
import type { CarTeam, SessionCode } from "@/lib/types";

const YEAR = 2026;

const STRAIGHT_COLUMNS: Column[] = [
  { key: "top", label: "Top speed", unit: "km/h", get: (t) => t.top_speed, better: "high", note: "Highest speed on the lap from car telemetry" },
  { key: "st", label: "Speed trap", unit: "km/h", get: (t) => t.traps.st, better: "high", note: "Official speed-trap reading" },
  { key: "fl", label: "Finish line", unit: "km/h", get: (t) => t.traps.fl, better: "high", note: "Official reading at the line" },
  { key: "i1", label: "Sector 1 trap", unit: "km/h", get: (t) => t.traps.i1, better: "high" },
  { key: "i2", label: "Sector 2 trap", unit: "km/h", get: (t) => t.traps.i2, better: "high" },
  { key: "fall", label: "Speed lost before braking", unit: "km/h", get: (t) => t.v_fall, digits: 1, better: "low", note: "Drop from the peak speed on a straight to the point braking starts: lifting or running out of electrical deployment" },
];

const CORNER_COLUMNS: Column[] = [
  { key: "slow", label: "Slow corners", unit: "km/h", get: (t) => t.corner_speed.slow, better: "high", note: "Average slowest speed through the slowest third of corners" },
  { key: "medium", label: "Medium corners", unit: "km/h", get: (t) => t.corner_speed.medium, better: "high" },
  { key: "fast", label: "Fast corners", unit: "km/h", get: (t) => t.corner_speed.fast, better: "high" },
];

function best(teams: CarTeam[], pick: (t: CarTeam) => number): { first: CarTeam; margin: number } | null {
  const sorted = [...teams].sort((a, b) => pick(a) - pick(b));
  const first = sorted[0];
  const second = sorted[1];
  return first && second ? { first, margin: pick(second) - pick(first) } : null;
}

export function CarsPage() {
  const { round: roundParam, session: sessionParam } = useParams();
  const round = Number(roundParam);
  const code = sessionParam as SessionCode;
  const [params, setParams] = useSearchParams();
  const basisParam = params.get("basis") === "best" || params.get("basis") === "median" ? (params.get("basis") as "best" | "median") : null;
  const theme = useTheme();
  const cars = useQuery(carsQuery(YEAR, round, code, basisParam));
  const data = cars.data;

  const pal = useMemo(() => (data ? readPalette() : null), [data, theme]); // eslint-disable-line react-hooks/exhaustive-deps
  const gap = useMemo(() => (data && pal ? buildGapOption(data.teams, data.labels, pal, theme) : null), [data, pal, theme]);
  const tradeoff = useMemo(() => (data && pal ? buildTradeoffOption(data.teams, pal, theme) : null), [data, pal, theme]);
  const [accelRelative, setAccelRelative] = useState(true);
  const accel = useMemo(() => (data && pal ? buildAccelOption(data.teams, pal, theme, accelRelative) : null), [data, pal, theme, accelRelative]);

  if (cars.isPending) return <Loading what="car comparison" />;
  if (cars.error || !data || !pal) {
    return <QueryProblem error={cars.error} missing={{ title: "This session is not ready for car comparison", hint: `Run "npm run sync -- ${round} --sessions ${code}" in the project folder, then reload.` }} />;
  }

  const basis = data.basis;
  const leaders = data.labels.map((label, k) => ({ label, found: best(data.teams, (t) => t.times[k] ?? 0) }));
  const reference = data.teams[0];

  return (
    <div className="mx-auto max-w-[1300px]">
      <h1 className="text-[26px]">Cars</h1>
      <p className="mt-1 max-w-[72ch] text-[13px] text-ink-2">
        {basis === "best"
          ? "Each team is its quicker driver's fastest verified lap. One driver's mistake is not the car."
          : "Each team is its drivers' representative race laps (within 3% of their best clean lap), so this is race pace, not one lap."}
      </p>
      <CoverageNotice coverage={data.coverage} />
      <div role="group" aria-label="Basis" className="mt-4 inline-flex rounded-md border border-rule-strong p-0.5 text-[13px]">
        {(["best", "median"] as const).map((b) => (
          <button
            key={b}
            type="button"
            aria-pressed={basis === b}
            onClick={() => setParams({ basis: b })}
            className={`h-8 rounded px-3 ${basis === b ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {b === "best" ? "Fastest lap" : "Clean-lap pace"}
          </button>
        ))}
      </div>

      <PageNav items={[{ id: "quickest", label: "Quickest where" }, { id: "gap", label: "Gap by stretch" }, { id: "straights", label: "Straight-line speed" }, { id: "corners", label: "Corner speed" }, { id: "grip", label: "Grip against drag" }, { id: "acceleration", label: "Acceleration" }, { id: "time-spent", label: "Time spent" }]} />

      <section id="quickest" data-section className="mt-8" aria-label="Who is quickest where">
        <h2 className="text-[18px]">Who is quickest where</h2>
        <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 text-[14px] sm:grid-cols-2">
          {leaders.map(({ label, found }, k) =>
            found ? (
              <li key={label} className="flex items-baseline gap-2">
                <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: pal.stretch[k] }} />
                <span>
                  <b>{label}</b>: {found.first.team}
                  <span className="text-ink-2">{` by ${found.margin.toFixed(3)} s over the next car`}</span>
                </span>
              </li>
            ) : null,
          )}
        </ul>
      </section>

      <section id="gap" data-section className="mt-10" aria-label="Gap to the fastest car">
        <h2 className="text-[18px]">{`Gap to ${reference?.team}, by kind of stretch`}</h2>
        <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">
          Bars to the right are time lost to the fastest car on that kind of stretch, bars to the left are time gained; the diamond is the net gap, which matches the lap-time difference.
        </p>
        <div className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-2">
          {data.labels.map((l, k) => (
            <span key={l} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: pal.stretch[k] }} />
              {l}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rotate-45 bg-ink" />
            Net gap
          </span>
        </div>
        <div className="bg-sheet px-1 py-2">
          {gap ? <Chart option={gap.option} height={gap.height} label={`Gap to ${reference?.team} by kind of stretch for every team`} /> : null}
        </div>
        <ChartTable
          caption="Seconds slower than the fastest car, by kind of stretch"
          head={["Team", ...data.labels, "Net gap"]}
          rows={data.teams.map((t) => [t.team, ...t.vs_reference.map((v) => formatDelta(v, 3)), formatDelta(t.gap, 3)])}
        />
      </section>

      <section id="straights" data-section className="mt-10" aria-label="Straight-line speed">
        <h2 className="text-[18px]">Straight-line speed</h2>
        <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">Bars are scaled within each column; the best value is in bold. Slipstream helps a reading, so a single number can flatter a car that followed another.</p>
        <MetricTable teams={data.teams} columns={STRAIGHT_COLUMNS} theme={theme} caption="Straight-line speed by team" />
      </section>

      <section id="corners" data-section className="mt-10" aria-label="Corner speed">
        <h2 className="text-[18px]">Corner speed</h2>
        <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">Average slowest speed through the corners in each third of the circuit's corners, ranked slow, medium, fast by this circuit's own apex speeds.</p>
        <MetricTable teams={data.teams} columns={CORNER_COLUMNS} theme={theme} caption="Corner speed by team" />
      </section>

      <section id="grip" data-section className="mt-10" aria-label="Grip against drag">
        <h2 className="text-[18px]">Grip against drag</h2>
        <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">A car up and to the right has both grip and low drag. Cars on the diagonal have traded one for the other: wings trimmed for speed cost corner speed.</p>
        <div className="bg-sheet px-1 py-2">
          {tradeoff ? <Chart option={tradeoff.option} height={tradeoff.height} label="Corner speed against top speed for every team" /> : null}
        </div>
      </section>

      <section id="acceleration" data-section className="mt-10" aria-label="Acceleration">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-[18px]">Acceleration at full throttle</h2>
          <div role="group" aria-label="Acceleration view" className="inline-flex rounded-md border border-rule-strong p-0.5 text-[13px]">
            {([[true, "Against the field"], [false, "Absolute"]] as const).map(([rel, label]) => (
              <button key={label} type="button" aria-pressed={accelRelative === rel} onClick={() => setAccelRelative(rel)} className={`h-8 rounded px-3 ${accelRelative === rel ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">
          How hard each car accelerates, by speed, while the throttle is fully open and the brake is off (10 m/s² is about 1 g). Low speeds are traction off the corners; high speeds show power against drag and how long the electrical deployment lasts. It is an indicator, not a power measurement: slipstream, wind and the slope of the road move it.
        </p>
        <div className="bg-sheet px-1 py-2">
          {accel && accel.option && data.teams.some((t) => Object.values(t.accel ?? {}).some((v) => v != null)) ? (
            <Chart option={accel.option} height={accel.height} label="Full-throttle acceleration by speed for every team" />
          ) : (
            <p className="p-4 text-[13px] text-ink-2">Acceleration figures appear after this round is re-derived ("npm run derive").</p>
          )}
        </div>
        <ChartTable
          caption="Median full-throttle acceleration in metres per second squared, by speed range"
          head={["Team", "60–100", "100–150", "150–200", "200–250", "250–300", "300+"]}
          rows={data.teams.map((t) => [t.team, ...(["60", "100", "150", "200", "250", "300"] as const).map((k) => (t.accel?.[k] == null ? null : t.accel[k]!.toFixed(2)))])}
        />
      </section>

      <section id="time-spent" data-section className="mt-10" aria-label="How the lap is spent">
        <h2 className="text-[18px]">How the lap is spent</h2>
        <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">Share of lap time by driving state. Off-throttle is largely energy harvesting in 2026. Braking is the brake on/off signal and under-counts light trail-braking.</p>
        <ul className="space-y-2">
          {data.teams.map((t) => {
            // Solid colours with a label colour chosen for contrast on each one.
            const parts = [
              { key: "full", label: "Full throttle", v: t.shares.full, color: "var(--ink)", text: "var(--on-ink)" },
              { key: "part", label: "Part throttle", v: t.shares.part, color: "var(--ink-2)", text: "var(--on-ink)" },
              { key: "lift", label: "Off throttle", v: t.shares.lift, color: "var(--rule-strong)", text: "var(--ink)" },
              { key: "brake", label: "Braking", v: t.shares.brake, color: pal.stretch[1] ?? "var(--viz-2)", text: "var(--on-viz-2)" },
            ];
            return (
              <li key={t.team} className="grid grid-cols-[150px_1fr] items-center gap-3 text-[13px]">
                <span className="whitespace-nowrap">
                  <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: onGround(t.color, theme) }} />
                  {t.team}
                </span>
                <span className="flex h-5 overflow-hidden" role="img" aria-label={parts.map((p) => `${p.label} ${((p.v ?? 0) * 100).toFixed(1)}%`).join(", ")}>
                  {parts.map((p) => (
                    <span key={p.key} title={`${p.label} ${((p.v ?? 0) * 100).toFixed(1)}%`} className="flex items-center justify-center text-[12px]" style={{ width: `${(p.v ?? 0) * 100}%`, background: p.color, color: p.text, borderRight: "1px solid var(--sheet)" }}>
                      {(p.v ?? 0) > 0.08 ? `${((p.v ?? 0) * 100).toFixed(0)}` : ""}
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-x-5 text-[12px] text-ink-2">
          {["Full throttle", "Part throttle", "Off throttle", "Braking"].map((l, i) => (
            <span key={l} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: ["var(--ink)", "var(--ink-2)", "var(--rule-strong)", pal.stretch[1]][i] }} />
              {l}
            </span>
          ))}
        </div>
      </section>

      <section id="method" data-section className="mt-10 mb-10 max-w-[75ch] text-[12px] text-ink-2" aria-label="Method">
        <h2 className="text-[18px] text-ink">How to read this</h2>
        <p className="mt-2">
          Every lap is cut at the same distances, so a team's lap time splits exactly into straights and slow, medium and fast corners. Differences under {formatDelta(data.noise_floor_s ?? 0.03, 2).replace("+", "")} s per 100 m are inside the timing noise. 2026 cars deploy and harvest electrical energy differently from lap to lap, so a gap on the straights can be energy management rather than power or drag.
        </p>
      </section>
    </div>
  );
}
