import { useQueries, useQuery } from "@tanstack/react-query";
import { useParams, Link, useSearchParams } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { scheduleQuery, sessionLapsQuery } from "@/lib/api";
import { benchmarks, pairedGaps } from "@/lib/progress";
import { formatDelta, formatLapTime } from "@/lib/format";
import { lapRef, inks } from "@/lib/telemetry";
import { ScrollX } from "@/components/ScrollX";
import { Loading, Problem } from "@/components/Status";

export function ProgressPage() {
  const path = useParams(),
    year = Number(path.year),
    round = Number(path.round);
  const [params, setParams] = useSearchParams();
  const schedule = useQuery(scheduleQuery(year));
  const event = schedule.data?.events.find((e) => e.round === round);
  const sessions = event?.sessions.filter((s) => event.available.includes(s.code)) ?? [];
  const feeds = useQueries({ queries: sessions.map((s) => sessionLapsQuery(year, round, s.code)) });
  const all = feeds.flatMap((f) => f.data ?? []);
  const teams = [...new Set(all.map((l) => l.team))].sort();
  const team = teams.find((t) => t === params.get("team")) ?? teams[0] ?? "";
  const compound = all.find((l) => l.compound === params.get("compound"))?.compound ?? "";
  const green = params.has("green");
  const drivers = [...new Set(all.filter((l) => l.team === team).map((l) => l.driver))].sort();
  const update = (key: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(key, v);
    else next.delete(key);
    setParams(next);
  };
  if (feeds.some((f) => f.isPending)) return <Loading what="weekend benchmarks" />;
  if (feeds.some((f) => f.error)) return <Problem title="One of the session lap tables is unavailable" />;
  const table = sessions.map((s, i) => {
    const field = benchmarks(feeds[i]?.data ?? [], compound, green);
    return { ...s, field, ...pairedGaps(field, team) };
  });
  const focus = table.find((r) => r.code === path.session) ?? table[0];
  const max = Math.max(1, ...table.flatMap((r) => r.pair.map((d) => d.gap)));
  const paired = table.filter((t) => t.mean != null);
  const first = paired[0],
    last = paired.at(-1);
  const delta = first && last && first !== last ? last.mean! - first.mean! : null;
  return (
    <div className="mx-auto max-w-[1350px] development">
      <h1 className="text-[26px]">Driver & car development</h1>
      <p className="mt-1 text-[14px] text-ink-2">
        Track both drivers against the fastest verified lap in each session. A smaller gap means they moved closer
        to the front.
      </p>
      <div className="filters">
        <select className="ctrl" aria-label="Team" value={team} onChange={(e) => update("team", e.target.value)}>
          {teams.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          className="ctrl"
          aria-label="Tyre compound"
          value={compound}
          onChange={(e) => update("compound", e.target.value)}
        >
          <option value="">All compounds</option>
          {[...new Set(all.map((l) => l.compound).filter(Boolean))].map((c) => (
            <option key={c} value={c!}>
              {c}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={green} onChange={() => update("green", green ? "" : "1")} /> Green laps
          only
        </label>
        <Link
          className="text-link"
          to={`/${year}/${round}/${path.session}/season?teams=${encodeURIComponent(team)}#form`}
        >
          Season trend <ArrowUpRight size={14} />
        </Link>
      </div>
      <div className="progress-grid">
        <section data-section>
          <h2 className="text-lg">{team} · Gap to fastest</h2>
          <div className="legend my-4">
            {drivers.map((d, j) => (
              <span key={d}>
                <i style={{ background: inks[j] ?? "var(--link)" }} />
                {d}
              </span>
            ))}
          </div>
          {table.map((row) => (
            <div key={row.code} className="bar-row">
              <b>{row.code}</b>
              <div>
                {row.pair.length
                  ? row.pair.map(({ gap, lap }) => (
                      <div className="benchmark" key={lap.driver}>
                        <div>
                          <i
                            style={{
                              width: Math.max(0.6, (gap / max) * 100) + "%",
                              background: inks[drivers.indexOf(lap.driver)] ?? "var(--link)",
                            }}
                          />
                        </div>
                        <span>
                          {lap.driver} {gap.toFixed(2)}%
                        </span>
                      </div>
                    ))
                  : "No matching laps"}
              </div>
            </div>
          ))}
          <p className="mt-5 text-sm">
            {delta != null
              ? `The two-driver mean gap changed by ${formatDelta(delta, 2)} percentage points from ${first!.code} to ${last!.code}.`
              : "Two sessions with both drivers are needed for a trend."}
          </p>
          <p className="caption">
            If both drivers improve, check whether the gain comes in the same sections. Fuel, traffic, weather,
            setup, tyre age and energy use can all move the gap. Public timing alone cannot isolate an upgrade or
            driver skill.
          </p>
        </section>
        <section data-section>
          <h2 className="text-lg">Teammate comparison</h2>
          <p className="caption">Each driver's fastest matching lap. Select a pair to inspect their telemetry.</p>
          <ScrollX label="Teammate comparisons">
            <table>
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Quicker lap</th>
                  <th>Other lap</th>
                  <th>Gap</th>
                  <th>Mean to field best</th>
                </tr>
              </thead>
              <tbody>
                {table.map((r) => (
                  <tr key={r.code}>
                    <th>{r.name}</th>
                    {[0, 1].map((i) => {
                      const v = r.pair[i];
                      return (
                        <td key={i}>
                          {v ? (
                            <>
                              <b>{v.lap.driver}</b> {formatLapTime(v.lap.lap_time)}
                              <small>
                                {v.lap.compound} · L{v.lap.lap} · {v.count} eligible
                              </small>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      );
                    })}
                    <td>
                      {r.split != null ? (
                        <Link
                          className="text-link"
                          to={`/${year}/${round}/${r.code}/duel?laps=${r.pair.map((p) => lapRef(r.code, p.lap)).join(",")}`}
                        >
                          {r.split.toFixed(3)} s <ArrowUpRight size={13} />
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{r.mean != null ? r.mean.toFixed(2) + "%" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </section>
      </div>
      <section data-section className="mt-5">
        <h2 className="text-lg">Session ranking · {focus?.name}</h2>
        <p className="caption">
          Choose a team to follow both drivers across the weekend. The same tyre and flag filters apply to the
          entire field.
        </p>
        <ScrollX label="Driver leaderboard">
          <table>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Driver</th>
                <th>Team</th>
                <th>Best time</th>
                <th>Gap</th>
                <th>Tyre</th>
                <th>Age</th>
                <th>Eligible laps</th>
              </tr>
            </thead>
            <tbody>
              {focus?.field.map(({ lap, gap, count }, i) => (
                <tr key={lap.driver} className={lap.team === team ? "chosen" : ""}>
                  <td>{i + 1}</td>
                  <th>{lap.driver}</th>
                  <td>
                    <button className="text-link" onClick={() => update("team", lap.team)}>
                      {lap.team}
                    </button>
                  </td>
                  <td>{formatLapTime(lap.lap_time)}</td>
                  <td>{gap.toFixed(2)}%</td>
                  <td>{lap.compound}</td>
                  <td>{lap.tyre_life ?? "—"}</td>
                  <td>{count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      </section>
    </div>
  );
}
