import { useQuery } from "@tanstack/react-query";
import { ScrollX } from "@/components/ScrollX";
import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { Chart } from "@/charts/Chart";
import { readPalette } from "@/charts/palette";
import { buildFormOption, buildPointsOption, type FormMetric } from "@/charts/season-options";
import { ChartTable } from "@/components/ChartTable";
import { DriverChips } from "@/components/DriverChips";
import { PageNav } from "@/components/PageNav";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading } from "@/components/Status";
import { seasonQuery } from "@/lib/api";
import { onGround } from "@/lib/colors";
import { formatDelta } from "@/lib/format";
import { driverSummaries, headToHeads, teamSummaries } from "@/lib/season";
import { useTheme } from "@/lib/theme";

const YEAR = 2026;

function Dot({ color, theme }: { color: string | null; theme: ReturnType<typeof useTheme> }) {
  return <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: onGround(color, theme) }} />;
}

export function SeasonPage() {
  const theme = useTheme();
  const [params, setParams] = useSearchParams();
  const season = useQuery(seasonQuery(YEAR));
  const data = season.data;
  const drivers = useMemo(() => (data ? driverSummaries(data) : []), [data]);
  const teams = useMemo(() => (data ? teamSummaries(data) : []), [data]);
  const duos = useMemo(() => (data ? headToHeads(data) : []), [data]);
  const pal = useMemo(() => (data ? readPalette() : null), [data, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const metric: FormMetric = params.get("form") === "pace" ? "pace" : "quali";
  const selectedDrivers = (params.get("drivers") ?? "").split(",").filter(Boolean);
  const chartDrivers = selectedDrivers.length ? selectedDrivers : drivers.slice(0, 6).map((d) => d.code);
  const selectedTeams = (params.get("teams") ?? "").split(",").filter(Boolean);
  const chartTeams = selectedTeams.length ? selectedTeams : teams.slice(0, 5).map((t) => t.team);
  const toggle = (key: "drivers" | "teams", list: string[], value: string) => {
    const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    const copy = new URLSearchParams(params);
    copy.set(key, next.join(","));
    setParams(copy, { replace: true });
  };

  // Cheap to rebuild (a few hundred points), and this page has no state that changes on hover.
  const points = data && pal ? buildPointsOption(data, chartDrivers, pal, theme) : null;
  const form = data && pal ? buildFormOption(data, chartTeams, metric, pal, theme) : null;

  if (season.isPending) return <Loading what="season" />;
  if (season.error || !data) return <QueryProblem error={season.error} missing={{ title: "The season summary has not been built yet", hint: 'Run "npm run season" in the project folder, then reload.' }} />;

  const done = data.rounds.filter((r) => r.done);
  const colorOf = (team: string) => data.team_colors[team] ?? null;
  const chipDrivers = drivers.map((d) => ({ abbr: d.code, color: d.color ?? colorOf(d.team), team: d.team }));

  return (
    <div className="mx-auto max-w-[1300px]">
      <h1 className="text-[26px]">{`${YEAR} season`}</h1>
      <p className="mt-1 max-w-[75ch] text-[13px] text-ink-2">{`${done.length} of ${data.rounds.length} rounds run. Results and standings are official; pace comes from verified laps, so it fills in as sessions are synced.`}</p>

      <PageNav items={[{ id: "standings", label: "Standings" }, { id: "points", label: "Points" }, { id: "form", label: "Form by round" }, { id: "teammates", label: "Teammates" }]} />

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section id="standings" data-section aria-label="Drivers' championship">
          <h2 className="text-[18px]">Drivers</h2>
          <ScrollX label="Drivers championship table, scrolls sideways" className="mt-3">
            <table className="w-full min-w-[520px] border-collapse text-[13px]">
              <caption className="sr-only">Drivers' championship standings</caption>
              <thead>
                <tr className="border-b border-rule-strong text-left text-ink-2">
                  {["Position", "Driver", "Team", "Points", "Wins", "Podiums", "Poles", "Average finish", "Retirements"].map((h, i) => (
                    <th key={i} scope="col" className={`py-2 pr-3 font-medium ${i === 0 ? "sr-only" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {drivers.map((d, i) => (
                  <tr key={d.code} className="border-b border-rule">
                    <td className="py-1.5 pr-3 text-ink-2">{i + 1}</td>
                    <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-semibold"><Dot color={d.color ?? colorOf(d.team)} theme={theme} />{d.name}</th>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-ink-2">{d.team}</td>
                    <td className="py-1.5 pr-3 font-semibold">{d.points}</td>
                    <td className="py-1.5 pr-3">{d.wins || ""}</td>
                    <td className="py-1.5 pr-3">{d.podiums || ""}</td>
                    <td className="py-1.5 pr-3">{d.poles || ""}</td>
                    <td className="py-1.5 pr-3">{d.avgFinish != null ? d.avgFinish.toFixed(1) : "–"}</td>
                    <td className="py-1.5">{d.dnfs || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </section>
        <section aria-label="Constructors' championship">
          <h2 className="text-[18px]">Constructors</h2>
          <table className="mt-3 w-full border-collapse text-[13px]">
            <caption className="sr-only">Constructors' championship standings</caption>
            <thead>
              <tr className="border-b border-rule-strong text-left text-ink-2">
                <th scope="col" className="sr-only">Position</th>
                <th scope="col" className="py-2 pr-3 font-medium">Team</th>
                <th scope="col" className="py-2 font-medium">Points</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((t, i) => (
                <tr key={t.team} className="border-b border-rule">
                  <td className="py-1.5 pr-3 text-ink-2">{i + 1}</td>
                  <th scope="row" className="py-1.5 pr-3 text-left font-semibold"><Dot color={t.color} theme={theme} />{t.team}</th>
                  <td className="py-1.5 font-semibold">{t.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section id="points" data-section className="mt-10" aria-label="Points through the season">
        <h2 className="text-[18px]">Points through the season</h2>
        <p className="mt-1 mb-3 text-[12px] text-ink-2">Cumulative points after every round. Teammates share a colour; the second is dashed.</p>
        <div className="mb-3"><DriverChips drivers={chipDrivers} selected={chartDrivers} onToggle={(v) => toggle("drivers", chartDrivers, v)} theme={theme} label="Drivers in the points chart" /></div>
        <div className="bg-sheet px-1 py-2">{points ? <Chart option={points.option} height={points.height} label="Championship points by round" /> : null}</div>
        <ChartTable
          caption="Championship points after each round for the chosen drivers"
          head={["Round", ...chartDrivers]}
          rows={done.map((r) => [`${r.round} ${r.name}`, ...chartDrivers.map((d) => r.driver_points?.[d] ?? null)])}
        />
      </section>

      <section id="form" data-section className="mt-10" aria-label="Form by round">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-[18px]">Who is getting quicker</h2>
          <div role="group" aria-label="Measure" className="inline-flex rounded-md border border-rule-strong p-0.5 text-[13px]">
            {([["quali", "Qualifying"], ["pace", "Race pace"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={metric === key} onClick={() => { const c = new URLSearchParams(params); c.set("form", key); setParams(c, { replace: true }); }} className={`h-8 rounded px-3 ${metric === key ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">
          {metric === "quali"
            ? "Each team's quicker driver in qualifying, as a percentage slower than the fastest time of the session. A line falling is a car getting closer."
            : "Each team's average race pace (median clean lap at equal fuel load) as a percentage slower than the quickest car that race. Rounds are missing until their race is synced."}
        </p>
        <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Teams in the form chart">
          {teams.map((t) => {
            const on = chartTeams.includes(t.team);
            return (
              <button key={t.team} type="button" aria-pressed={on} onClick={() => toggle("teams", chartTeams, t.team)} className={`flex h-8 items-center gap-1.5 rounded-md border px-2 text-[13px] ${on ? "border-ink bg-ink text-on-ink" : "border-rule-strong text-ink-2 hover:text-ink"}`}>
                <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: onGround(t.color, theme), outline: on ? "1.5px solid var(--on-ink)" : "none" }} />
                {t.team}
              </button>
            );
          })}
        </div>
        <div className="bg-sheet px-1 py-2">{form ? <Chart option={form.option} height={form.height} label="Gap to the quickest car by round" /> : null}</div>
        <ChartTable
          caption={metric === "quali" ? "Qualifying gap to the fastest time, percent, for the chosen teams" : "Race pace gap to the quickest car, percent, for the chosen teams"}
          head={["Round", ...chartTeams]}
          rows={done.map((r) => [
            `${r.round} ${r.name}`,
            ...chartTeams.map((t) => {
              const gaps = metric === "quali" ? (r.quali ?? []).filter((q) => q.team === t && q.gap_pct != null).map((q) => q.gap_pct as number) : (r.pace ?? []).filter((p) => p.team === t).map((p) => p.gap_pct);
              if (!gaps.length) return null;
              return (metric === "quali" ? Math.min(...gaps) : gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2);
            }),
          ])}
        />
      </section>

      <section id="teammates" data-section className="mt-10 mb-10" aria-label="Teammates">
        <h2 className="text-[18px]">Teammates head to head</h2>
        <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">On the rounds both drivers ran. Positive gaps mean the first-named driver is quicker; points only count rounds both finished the race.</p>
        <ScrollX label="Teammate comparison, scrolls sideways">
          <table className="w-full min-w-[640px] border-collapse text-[13px]">
            <caption className="sr-only">Teammate comparison</caption>
            <thead>
              <tr className="border-b border-rule-strong text-left text-ink-2">
                {["Team", "Drivers", "Qualifying", "Race finish", "Qualifying gap", "Race pace gap", "Points"].map((h) => (
                  <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {duos.map((d) => (
                <tr key={d.team} className="border-b border-rule">
                  <th scope="row" className="whitespace-nowrap py-2 pr-3 text-left font-semibold"><Dot color={colorOf(d.team)} theme={theme} />{d.team}</th>
                  <td className="py-2 pr-3">{`${d.a} and ${d.b}`}</td>
                  <td className="py-2 pr-3">{`${d.qualiA}–${d.qualiB}`}</td>
                  <td className="py-2 pr-3">{`${d.raceA}–${d.raceB}`}</td>
                  <td className="py-2 pr-3">{d.qualiGapPct != null ? `${formatDelta(d.qualiGapPct, 2)}%` : "–"}</td>
                  <td className="py-2 pr-3">{d.paceGapPct != null ? `${formatDelta(d.paceGapPct, 2)}%` : "–"}</td>
                  <td className="py-2">{`${d.pointsA}–${d.pointsB}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      </section>
    </div>
  );
}
