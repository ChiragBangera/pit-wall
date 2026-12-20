import { useQuery } from "@tanstack/react-query";
import { ScrollX } from "@/components/ScrollX";
import { Link, useParams } from "react-router";
import { QueryProblem } from "@/components/QueryProblem";
import { SectionHead } from "@/components/SectionHead";
import { Loading, Problem } from "@/components/Status";
import { TeamDot } from "@/components/TeamDot";
import { carsQuery, raceQuery, scheduleQuery, seasonQuery } from "@/lib/api";
import { buildFacts } from "@/lib/debrief";


export function DebriefPage() {
  const year = Number(useParams().year);
  const round = Number(useParams().round);
  const season = useQuery(seasonQuery(year));
  const weekend = useQuery(scheduleQuery(year)).data?.events.find((e)=>e.round===round);
  const race = useQuery({ ...raceQuery(year, round, "R"), enabled: !!weekend?.available.includes("R") });
  const cars = useQuery({ ...carsQuery(year, round, "Q", null), enabled: !!weekend?.available.includes("Q") });

  if (season.isPending) return <Loading what="weekend" />;
  const info = season.data?.rounds.find((r) => r.round === round);
  if (season.error) return <QueryProblem error={season.error} missing={{ title: "The season summary has not been built yet", hint: 'Standings refresh automatically when results become available.' }} />;
  if (!info) return <Problem title="This weekend is not in the season summary yet">Standings refresh automatically when results become available.</Problem>;
  if (!info.done) return <Problem title="Race results are pending">Pick an earlier round from the menu above.</Problem>;

  const facts = buildFacts(info, race.data ?? null, cars.data ?? null);
  const results = info.race ?? [];
  const colorOf = (team: string) => season.data?.team_colors[team] ?? null;
  const base = `/${year}/${round}`;
  const winner = results.find((r) => r.position === 1);

  return (
    <div className="mx-auto max-w-[1100px]">
      <h1 className="text-[26px]">{info.name}</h1>
      <p className="mt-1 text-[13px] text-ink-2">{`Round ${info.round}, ${new Date(info.date).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.${winner ? ` Won by ${winner.name} for ${winner.team}.` : ""}`}</p>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section aria-label="What stood out">
          <SectionHead title="What stood out" />
          {race.isPending ? (
            <Loading what="race data" />
          ) : facts.length === 0 ? (
            <p className="mt-2 text-[13px] text-ink-2">More detail appears as the weekend loads.</p>
          ) : (
            <ul className="mt-3 divide-y divide-rule">
              {facts.map((f) => (
                <li key={f.id} className="flex items-baseline justify-between gap-4 py-3">
                  <span className="text-[15px]">{f.text}</span>
                  <Link className="shrink-0 text-[13px] text-ink-2 underline underline-offset-2 hover:text-ink" to={`${base}/R/${f.link.to}`}>
                    {f.link.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-10">
            <SectionHead title="Go deeper" />
          </div>
          <ul className="mt-3 space-y-1.5 text-[14px]">
            <li><Link className="underline underline-offset-2" to={`${base}/Q/duel`}>Fastest verified qualifying laps, corner by corner</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/Q/cars`}>Which car is quickest where, in qualifying trim</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/R/race`}>Race strategy, pace and tyre wear</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/Q/track`}>What this circuit asks of a car</Link></li>
          </ul>
        </section>

        <section aria-label="Race classification">
          <SectionHead title="Result" />
          <ScrollX label="Race classification, scrolls sideways" className="mt-3">
            <table className="w-full min-w-[440px] border-collapse text-[13px]">
              <caption className="sr-only">Race classification</caption>
              <thead>
                <tr className="border-b border-rule-strong text-left text-ink-2">
                  {["Position", "Driver", "Grid", "Change", "Points", "Status"].map((h, i) => (
                    <th key={i} scope="col" className={`py-2 pr-3 font-medium ${i === 0 ? "sr-only" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((r) => {
                  const change = r.grid >= 1 ? r.grid - r.position : null;
                  return (
                    <tr key={r.code} className="border-b border-rule">
                      <td className="py-1.5 pr-3 text-ink-2">{r.position}</td>
                      <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-semibold">
                        <TeamDot color={colorOf(r.team)} />
                        {r.name}
                      </th>
                      <td className="py-1.5 pr-3">{r.grid || "pit"}</td>
                      <td className="py-1.5 pr-3" style={{ color: change == null || change === 0 ? undefined : change > 0 ? "var(--good)" : "var(--bad)" }}>
                        {change == null || change === 0 ? "" : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}`}
                      </td>
                      <td className="py-1.5 pr-3">{r.points || ""}</td>
                      <td className="py-1.5 text-ink-2">{r.status === "Finished" ? "" : r.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
        </section>
      </div>
    </div>
  );
}
