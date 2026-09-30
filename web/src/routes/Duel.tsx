import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { buildDuelOption } from "@/charts/duel-option";
import { Chart } from "@/charts/Chart";
import { readPalette } from "@/charts/palette";
import { Breakdown } from "@/components/Breakdown";
import { CornerTable } from "@/components/CornerTable";
import { CoverageNotice } from "@/components/CoverageNotice";
import { LapContext } from "@/components/LapContext";
import { LapPicker } from "@/components/LapPicker";
import { PageNav } from "@/components/PageNav";
import { QualityBadge } from "@/components/QualityBadge";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading } from "@/components/Status";
import { TimeSpent } from "@/components/TimeSpent";
import { TrackMap } from "@/components/TrackMap";
import { duelQuery, scheduleQuery, sessionLapsQuery, sessionMetaQuery } from "@/lib/api";
import { lapStyles } from "@/lib/colors";
import { formatDelta, formatLapTime } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import type { SessionCode } from "@/lib/types";
import { useElementWidth } from "@/lib/use-element-width";

const YEAR = 2026;

export function DuelPage() {
  const { round: roundParam, session: sessionParam } = useParams();
  const round = Number(roundParam);
  const code = sessionParam as SessionCode;
  const [params, setParams] = useSearchParams();
  const refs = useMemo(() => (params.get("laps") ?? "").split(",").filter(Boolean), [params]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [activeWindow, setActiveWindow] = useState<number | null>(null);
  const [chartBox, chartWidth] = useElementWidth<HTMLDivElement>();
  const theme = useTheme();

  const meta = useQuery(sessionMetaQuery(YEAR, round, code));
  const laps = useQuery(sessionLapsQuery(YEAR, round, code));
  const settled = refs.filter((r) => !r.endsWith(":"));
  const duel = useQuery(duelQuery(YEAR, round, settled.length === refs.length ? refs : []));
  const schedule = useQuery(scheduleQuery(YEAR));
  const weekend = schedule.data?.events.find((e) => e.round === round);
  const sessions = (weekend?.sessions ?? []).filter((s) => weekend?.available.includes(s.code));

  // A side whose session has just changed arrives as "code:driver:" and is completed here with that
  // driver's fastest lap in the new session (or the session's quickest lap if they did not run).
  const pending = refs.findIndex((r) => r.endsWith(":"));
  const pendingCode = pending >= 0 ? (refs[pending]!.split(":")[0] as SessionCode) : null;
  const pendingLaps = useQuery({ ...sessionLapsQuery(YEAR, round, pendingCode ?? code), enabled: pendingCode != null });
  useEffect(() => {
    if (pending < 0 || !pendingLaps.data || !pendingCode) return;
    const [, driver] = refs[pending]!.split(":");
    const rows = pendingLaps.data.filter((l) => l.comparable && l.lap_time != null).sort((a, b) => (a.lap_time ?? 0) - (b.lap_time ?? 0));
    const pick = rows.find((l) => l.driver === driver) ?? rows[0];
    if (!pick) return;
    const next = [...refs];
    next[pending] = `${pendingCode}:${pick.driver}:${pick.lap}`;
    setParams({ laps: next.join(",") }, { replace: true });
  }, [pending, pendingLaps.data, pendingCode, refs, setParams]);

  // Default to the fastest verified lap of the top two classified drivers.
  useEffect(() => {
    if (refs.length >= 2 || !meta.data || !laps.data) return;
    const ranked = [...meta.data.drivers].filter((d) => d.position != null).sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
    const picks = ranked.slice(0, 2).map((d) => {
      const best = laps.data.filter((l) => l.driver === d.abbr && l.comparable && l.lap_time != null).sort((a, b) => (a.lap_time ?? 0) - (b.lap_time ?? 0))[0];
      return best ? `${code}:${d.abbr}:${best.lap}` : null;
    });
    if (picks.every(Boolean)) setParams({ laps: picks.join(",") }, { replace: true });
  }, [refs.length, meta.data, laps.data, code, setParams]);

  const data = duel.data;
  const analysis = data?.analysis ?? null;
  const windows = analysis?.windows ?? [];
  const styles = useMemo(() => (data ? lapStyles(data.laps, theme) : []), [data, theme]);
  const chart = useMemo(
    () =>
      data && meta.data && chartWidth > 0
        ? buildDuelOption(data, styles, meta.data.circuit.corners, windows, activeWindow, readPalette(), chartWidth)
        : null,
    // `styles` changes with the theme, which re-reads the palette
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, styles, meta.data, chartWidth, activeWindow],
  );
  const noiseFloor = data?.noise_floor_s ?? 0.03;
  const active = windows.find((w) => w.index === activeWindow) ?? null;
  const names = data?.laps.map((l) => l.label) ?? [];
  const colors = styles.map((s) => s.color);

  // The sentences worth reading: the biggest measured time differences between the two laps.
  const evidence = useMemo(
    () =>
      (analysis?.comparison ?? [])
        .filter((c) => c.significant && c.delta_time != null)
        .sort((a, b) => Math.abs(b.delta_time ?? 0) - Math.abs(a.delta_time ?? 0))
        .slice(0, 6),
    [analysis],
  );

  if (meta.isPending || laps.isPending) return <Loading what="session" />;
  if (meta.error) return <QueryProblem error={meta.error} missing={{ title: "This session has not been prepared yet", hint: `Run "npm run sync -- ${round} --sessions ${code}" in the project folder to download and analyse it, then reload.` }} />;
  if (!meta.data || !laps.data) return null;

  const setRef = (index: number, ref: string) => {
    const next = [...refs];
    next[index] = ref;
    setParams({ laps: next.join(",") });
  };
  const first = data?.laps[0];
  const second = data?.laps[1];
  const gap = data?.delta[0]?.[data.delta[0].length - 1];

  return (
    <div className="mx-auto max-w-[1500px]">
      <h1 className="text-[26px]">Compare laps</h1>
      <p className="mt-1 max-w-[70ch] text-[13px] text-ink-2">
        Two laps on the same stretch of road. Where the gap line rises, the first lap is pulling away.
      </p>

      <CoverageNotice coverage={{ aligned_laps: meta.data.quality.laps_total, timing_laps: meta.data.quality.timing_laps ?? null }} />
      <div className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-3">
        {[0, 1].map((i) => (
          <LapPicker
            key={i}
            label={i === 0 ? "First lap" : "Second lap"}
            year={YEAR}
            round={round}
            sessions={sessions}
            value={refs[i] ?? ""}
            swatch={styles[i]?.color ?? "var(--ink-3)"}
            dashed={styles[i]?.dash ?? false}
            onChange={(ref) => setRef(i, ref)}
          />
        ))}
      </div>

      {duel.isError ? (
        <div className="mt-8"><QueryProblem error={duel.error} missing={{ title: "These laps cannot be compared", hint: (duel.error as Error).message }} /></div>
      ) : !data || !first || !second ? (
        <Loading what="telemetry" />
      ) : (
        <>
          <PageNav items={[{ id: "telemetry", label: "Telemetry" }, { id: "evidence", label: "What the data says" }, { id: "corners", label: "Corner by corner" }]} />
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,1fr)_400px]">
            <section id="telemetry" data-section aria-label="Telemetry comparison">
              <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <p className="condensed text-[40px] font-bold leading-none">
                  {formatDelta(gap)}
                  <span className="ml-1 text-[18px] font-semibold text-ink-2">s</span>
                </p>
                <p className="text-[15px]">
                  {gap != null && gap >= 0 ? first.label : second.label} is faster by {formatLapTime(Math.abs(first.lap_time - second.lap_time))}
                  <span className="text-ink-2">{` (${first.label} ${formatLapTime(first.lap_time)}, ${second.label} ${formatLapTime(second.lap_time)})`}</span>
                </p>
              </div>
              {analysis ? <p className="mt-2 max-w-[70ch] text-[15px]">{analysis.headline}</p> : null}
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                {data.laps.map((lap, i) => (
                  <span key={lap.ref} className="flex items-center gap-2 text-[12px] text-ink-2">
                    <span aria-hidden className="inline-block w-5" style={{ borderTop: `2px ${styles[i]?.dash ? "dashed" : "solid"} ${styles[i]?.color}` }} />
                    {`${lap.label}, ${lap.compound?.toLowerCase() ?? "unknown tyre"}${lap.tyre_life != null ? `, ${lap.tyre_life} laps old` : ""}`}
                    <QualityBadge lap={lap} />
                  </span>
                ))}
              </div>
              <div ref={chartBox} className="mt-4 bg-sheet px-1 py-2">
                {chart ? (
                  <Chart option={chart.option} height={chart.height} label={`Speed, time gap, throttle, braking and gear for ${first.label} and ${second.label}`} onCursor={setCursor} />
                ) : null}
              </div>
              <p className="mt-2 text-[12px] text-ink-3">Shaded bands are the corners. Hold Ctrl and scroll, or pinch, to zoom the distance axis; drag to pan.</p>
            </section>

            <aside className="space-y-8" aria-label="Where the gap came from">
              {analysis ? (
                <section>
                  <h2 className="text-[18px]">Where the gap came from</h2>
                  <p className="mt-1 mb-3 text-[12px] text-ink-2">Lap time split by kind of stretch. The two laps add up to their official times.</p>
                  <Breakdown labels={analysis.breakdown.labels} times={analysis.breakdown.times} counts={analysis.breakdown.counts} names={names} colors={colors} noise={noiseFloor} />
                </section>
              ) : null}
              <section>
                <h2 className="text-[18px]">Who gained where</h2>
                <p className="mt-1 text-[12px] text-ink-2">{`Each 100 m is coloured by the quicker lap. Grey is within ±${noiseFloor.toFixed(2)} s, the measured timing noise.`}</p>
                <div className="mt-3 max-w-[520px] bg-sheet p-3">
                  <TrackMap
                    outline={meta.data.circuit.outline}
                    rotation={meta.data.circuit.rotation}
                    corners={meta.data.circuit.corners}
                    segments={data.segments[0]}
                    colors={[colors[0] ?? "#000", colors[1] ?? "#000"]}
                    tie={noiseFloor}
                    cursorS={cursor}
                    highlight={active ? { start: active.start, end: active.end } : null}
                    label={`Track map coloured by which of ${first.label} and ${second.label} was faster`}
                  />
                </div>
              </section>
            </aside>
          </div>

          {analysis ? (
            <>
              <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-3">
                <section id="evidence" data-section aria-label="What the data says">
                  <h2 className="text-[18px]">What the data says</h2>
                  {evidence.length === 0 ? (
                    <p className="mt-2 text-[13px] text-ink-2">No stretch differed by more than the timing noise.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-rule text-[13px]">
                      {evidence.map((c) => (
                        <li key={c.window} className="py-2" onMouseEnter={() => setActiveWindow(c.window)} onMouseLeave={() => setActiveWindow(null)}>
                          {c.sentence ?? `${c.gainer} gains ${Math.abs(c.delta_time ?? 0).toFixed(3)} s ${c.kind === "corner" ? "through" : "on the"} ${c.name}. ${c.facts.map((f) => f.text).join("; ")}.`}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section aria-label="Lap context">
                  <h2 className="text-[18px]">Are these laps comparable?</h2>
                  <div className="mt-2"><LapContext laps={data.laps} analysis={analysis} /></div>
                </section>
                <section aria-label="Time spent">
                  <h2 className="text-[18px]">How the lap was spent</h2>
                  <div className="mt-2"><TimeSpent names={names} colors={colors} summaries={analysis.summaries} /></div>
                </section>
              </div>
              <section id="corners" data-section aria-label="Corner by corner" className="mt-10">
                <h2 className="text-[18px]">Corner by corner</h2>
                <p className="mt-1 mb-3 max-w-[75ch] text-[12px] text-ink-2">
                  Every stretch of the lap, cut at the same distances for both laps. Brake points are good to about ±15 m on a single lap, so small gaps read as ties.
                </p>
                <CornerTable
                  windows={analysis.windows}
                  comparison={analysis.comparison}
                  metrics={analysis.metrics}
                  names={names}
                  colors={colors}
                  noise={noiseFloor}
                  activeWindow={activeWindow}
                  onActive={setActiveWindow}
                />
              </section>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
