import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Users, ArrowUpRight, Info } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { formatLapTime } from "@/lib/format";
import { ScrollX } from "@/components/ScrollX";
import { Breakdown } from "@/components/Breakdown";
import { CornerTable, Inspector } from "@/components/CornerTable";
import { LapContext } from "@/components/LapContext";
import { LapPicker } from "@/components/LapPicker";
import { QualityBadge } from "@/components/QualityBadge";
import { Loading, Problem } from "@/components/Status";
import { TimeSpent } from "@/components/TimeSpent";
import { TrackMap } from "@/components/TrackMap";
import { Traces, type Range } from "@/components/Traces";
import { duelQuery, scheduleQuery, sessionLapsQuery, sessionMetaQuery } from "@/lib/api";
import { bestPair, inks, lapRef, orderedLaps, strongest } from "@/lib/telemetry";
import type { DuelResponse, SessionCode, SessionMeta, Turn } from "@/lib/types";

function Board({ data, meta }: { data: DuelResponse; meta: SessionMeta }) {
  const [params, setParams] = useSearchParams();
  const best = useMemo(() => strongest(data.turns), [data]);
  const selected = data.turns.find((t) => t.name === params.get("turn"));
  const [range, zoom] = useState<Range>(() => (selected ? [selected.start, selected.end] : [0, data.length]));
  const [cursor, seek] = useState(selected?.s ?? best?.s ?? 0);
  const current = data.turns.find((t) => t.start <= cursor && cursor <= t.end);
  const turn =
    current ?? selected ?? data.turns.toSorted((a, b) => Math.abs(a.s - cursor) - Math.abs(b.s - cursor))[0];
  const names = data.laps.map((l) => l.label);
  const a = data.analysis;
  const change = (r: Range, t?: Turn) => {
    zoom(r);
    seek(t?.s ?? (r[0] + r[1]) / 2);
    const next = new URLSearchParams(params);
    if (t) next.set("turn", t.name);
    else next.delete("turn");
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const select = (t: Turn) => change([Math.max(0, t.start - 65), Math.min(data.length, t.end + 65)], t);
  return (
    <>
      <div className="workbench" id="traces">
        <Traces data={data} active={current} cursor={cursor} seek={seek} range={range} setRange={change} />
        <aside>
          <section className="panel map">
            <div className="panel-head">
              <h2>Track dominance</h2>
              <Link className="text-link" to={`/${data.year}/${data.round}/${meta.code}/track`}>
                {meta.event.location} <ArrowUpRight size={14} />
              </Link>
            </div>
            <TrackMap data={data} circuit={meta.circuit} active={turn} onSelect={select} cursor={cursor} />
            <div className="map-key">
              {[...names, "Within noise"].map((n, i) => (
                <span key={n}>
                  <i style={{ background: inks[i] ?? "var(--track)" }} />
                  {n}
                </span>
              ))}
              <span>per 100 m</span>
            </div>
          </section>
          {turn && <Inspector turn={turn} data={data} select={select} />}
        </aside>
      </div>
      {turn && (
        <CornerTable
          data={data}
          select={(t) => {
            select(t);
            document.getElementById("traces")?.scrollIntoView({ block: "start" });
          }}
        />
      )}
      {a && (
        <div className="detail-grid">
          <section className="panel">
            <h2>Time by track section</h2>
            <Breakdown {...a.breakdown} names={names} colors={inks} noise={data.noise_floor_s} />
          </section>
          <section className="panel">
            <h2>Pedal use & acceleration</h2>
            <TimeSpent names={names} colors={inks} summaries={a.summaries} />
          </section>
          <section className="panel">
            <h2>Conditions & data quality</h2>
            <LapContext laps={data.laps} analysis={a} />
            {data.laps.map((l) => (
              <div key={l.ref} className="quality">
                {l.label} · {l.source}
                <QualityBadge lap={l} />
              </div>
            ))}
            <p className="caption">
              {meta.name} · {meta.quality.laps_total} laps aligned from {meta.quality.timing_laps ?? "unknown"}{" "}
              timing records. Brake is an on/off signal. Throttle and speed are interpolated on a 5 m grid.
            </p>
          </section>
        </div>
      )}
    </>
  );
}

export function DuelPage() {
  const route = useParams();
  const year = Number(route.year),
    round = Number(route.round),
    code = route.session as SessionCode;
  const [params, setParams] = useSearchParams();
  const meta = useQuery(sessionMetaQuery(year, round, code));
  const laps = useQuery(sessionLapsQuery(year, round, code));
  const schedule = useQuery(scheduleQuery(year));
  const weekend = schedule.data?.events.find((e) => e.round === round);
  const sessions = (weekend?.sessions ?? []).filter((s) => weekend?.available.includes(s.code));
  const defaults = useMemo(() => bestPair(laps.data ?? [], code), [laps.data, code]);
  const refs = params.get("laps")?.split(",").slice(0, 2) ?? defaults;
  const pending = refs.findIndex((r) => r.endsWith(":"));
  const [nextCode, driver] = refs[pending]?.split(":") ?? [];
  const other = useQuery({
    ...sessionLapsQuery(year, round, (nextCode ?? code) as SessionCode),
    enabled: pending >= 0,
  });
  const resolved = [...refs];
  if (pending >= 0 && other.data) {
    const ordered = orderedLaps(other.data);
    const pick = ordered.find((l) => l.driver === driver);
    if (pick) resolved[pending] = lapRef(nextCode as SessionCode, pick);
  }
  const duplicate = resolved.length === 2 && resolved[0] === resolved[1];
  const waiting = resolved.some((r) => r.endsWith(":"));
  const completed = resolved.join(",");
  useEffect(() => {
    if (pending >= 0 && !waiting) setParams({ laps: completed }, { replace: true, preventScrollReset: true });
  }, [pending, waiting, completed, setParams]);
  const duel = useQuery(duelQuery(year, round, !waiting && !duplicate ? resolved : []));
  const data = duel.data;
  const update = (next: string[]) => setParams({ laps: next.join(",") });
  const first = data?.laps[0];
  const leftCode = (first?.session ?? code) as SessionCode;
  const left = useQuery(sessionLapsQuery(year, round, leftCode));
  const teammate = orderedLaps(left.data ?? []).find((l) => l.driver !== first?.driver && l.team === first?.team);
  const gap = data?.delta[0]?.at(-1);
  const retry = (
    <button className="ctrl mt-3" onClick={() => setParams({})}>
      Use fastest verified laps
    </button>
  );
  if (meta.isPending || laps.isPending) return <Loading what="session" />;
  if (meta.error || laps.error || !meta.data)
    return (
      <Problem title="Could not read session data">Choose another session or check the local engine.</Problem>
    );
  const timed = (laps.data ?? [])
    .filter((l) => l.timing_valid && l.lap_time != null)
    .sort((a, b) => a.lap_time! - b.lap_time!);
  const usable = timed.filter((l) => l.comparable);
  if (refs.length < 2) {
    const quickest = timed.filter((l, i) => timed.findIndex((t) => t.driver === l.driver) === i);
    return (
      <section data-section className="development">
        <h1 className="text-xl">Session timing</h1>
        <p className="caption">
          Only {usable.length} of {timed.length} timed flying laps have usable car telemetry. Speed or pedal data
          was missing, frozen or inconsistent with the position feed. Two complete traces are needed for a
          comparison.
        </p>
        {quickest.length > 0 && (
          <ScrollX label="Best timed laps">
            <table>
              <thead>
                <tr>
                  <th>Driver</th>
                  <th>Team</th>
                  <th>Lap</th>
                  <th>Time</th>
                  <th>Tyre</th>
                </tr>
              </thead>
              <tbody>
                {quickest.map((l) => (
                  <tr key={l.driver}>
                    <th>{l.driver}</th>
                    <td>{l.team}</td>
                    <td>{l.lap}</td>
                    <td>{formatLapTime(l.lap_time)}</td>
                    <td>{l.compound ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        )}
      </section>
    );
  }
  return (
    <div className="telemetry">
      <h1 className="sr-only">Lap comparison</h1>
      {usable.length < timed.length * 0.9 && (
        <p className="mb-3 text-sm text-warn" role="note">
          Partial car telemetry · {usable.length} of {timed.length} timed flying laps passed the signal checks.
          Only these laps are available for comparison.
        </p>
      )}
      <div className="pair-grid">
        <div className="drivers panel">
          {resolved.map((value, index) => (
            <LapPicker
              key={index}
              index={index}
              year={year}
              round={round}
              sessions={sessions}
              value={value}
              onChange={(ref) => update(resolved.map((r, j) => (index === j ? ref : r)))}
            />
          ))}
          <button
            className="swap icon"
            aria-label="Swap reference lap"
            title="Swap reference lap"
            onClick={() => update(resolved.toReversed())}
          >
            <ArrowLeftRight size={15} />
          </button>
        </div>
        <div className="panel gap-box">
          <div className="gap-total">
            <span>Lap gap</span>
            <b style={{ color: gap ? inks[gap > 0 ? 0 : 1] : undefined }}>
              {gap != null ? Math.abs(gap).toFixed(3) + " s" : "—"}
            </b>
            <span>{gap === 0 ? "Level" : gap && data ? data.laps[gap > 0 ? 0 : 1]!.label + " faster" : ""}</span>
          </div>
          <div className="splits">
            {[0, 1, 2].map((i) => {
              const a = first?.sectors[i],
                b = data?.laps[1]?.sectors[i],
                d = a != null && b != null ? b - a : null;
              const winner = d && data ? data.laps[d > 0 ? 0 : 1] : null;
              const label =
                winner && first?.driver === data?.laps[1]?.driver
                  ? first?.session === data?.laps[1]?.session
                    ? `L${winner.lap}`
                    : winner.session
                  : winner?.driver;
              return (
                <div
                  key={i}
                  title={data?.laps.map((l) => l.label + " " + (l.sectors[i]?.toFixed(3) ?? "—")).join(" / ")}
                >
                  <span>
                    S{i + 1}
                    {label ? " " + label : ""}
                  </span>
                  <b style={{ color: d ? inks[d > 0 ? 0 : 1] : undefined }}>
                    {d != null ? Math.abs(d).toFixed(3) : "—"}
                  </b>
                  <i style={{ background: d ? inks[d > 0 ? 0 : 1] : "var(--track)" }} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {duplicate ? (
        <>
          <Problem title="Same lap on both sides">Choose another lap or driver.</Problem>
          {retry}
        </>
      ) : duel.error || (waiting && (!other.isPending || other.isError)) ? (
        <>
          <Problem title="Unable to compare these laps">
            {duel.error?.message ??
              `No verified laps for ${driver} in ${nextCode}. Choose a driver with a recorded time.`}
          </Problem>
          {retry}
        </>
      ) : !data ? (
        <Loading what="traces" />
      ) : (
        <>
          <div className="compare-meta">
            <div className="legend">
              {data.laps.map((l, i) => (
                <span key={l.ref}>
                  <i style={{ background: inks[i] }} />
                  {l.label}
                </span>
              ))}
            </div>
            <span className="condition">
              <Info size={14} />
              {data.analysis?.context.like_for_like
                ? "Similar tyres and flags"
                : data.analysis?.context.reasons.join(" · ") || "Verified laps"}
            </span>
            {teammate && (
              <button className="text-link" onClick={() => update([resolved[0]!, lapRef(leftCode, teammate)])}>
                <Users size={14} />
                Compare teammate · {teammate.driver}
              </button>
            )}
          </div>
          <Board key={resolved.join()} data={data} meta={meta.data} />
        </>
      )}
    </div>
  );
}
