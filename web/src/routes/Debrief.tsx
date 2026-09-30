import { useQuery } from "@tanstack/react-query";
import { ScrollX } from "@/components/ScrollX";
import { Link, useParams } from "react-router";
import { QueryProblem } from "@/components/QueryProblem";
import { Loading, Problem } from "@/components/Status";
import { carsQuery, raceQuery, seasonQuery } from "@/lib/api";
import { onGround } from "@/lib/colors";
import { buildFacts } from "@/lib/debrief";
import { useTheme } from "@/lib/theme";

const YEAR = 2026;

export function DebriefPage() {
  const round = Number(useParams().round);
  const theme = useTheme();
  const season = useQuery(seasonQuery(YEAR));
  const race = useQuery({ ...raceQuery(YEAR, round, "R"), retry: false });
  const cars = useQuery({ ...carsQuery(YEAR, round, "Q", null), retry: false });

  if (season.isPending) return <Loading what="weekend" />;
  const info = season.data?.rounds.find((r) => r.round === round);
  if (season.error) return <QueryProblem error={season.error} missing={{ title: "The season summary has not been built yet", hint: 'Run "npm run season" in the project folder, then reload.' }} />;
  if (!info) return <Problem title="This weekend is not in the season summary yet">Run "npm run season" in the project folder, then reload.</Problem>;
  if (!info.done) return <Problem title="This race has not been run yet">Pick an earlier round from the menu above.</Problem>;

  const facts = buildFacts(info, race.data ?? null, cars.data ?? null);
  const results = info.race ?? [];
  const colorOf = (team: string) => season.data?.team_colors[team] ?? null;
  const base = `/${YEAR}/${round}`;
  const winner = results.find((r) => r.position === 1);

  return (
    <div className="mx-auto max-w-[1100px]">
      <h1 className="text-[26px]">{info.name}</h1>
      <p className="mt-1 text-[13px] text-ink-2">{`Round ${info.round}, ${new Date(info.date).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.${winner ? ` Won by ${winner.name} for ${winner.team}.` : ""}`}</p>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section aria-label="What stood out">
          <h2 className="text-[18px]">What stood out</h2>
          {race.isPending ? (
            <Loading what="race data" />
          ) : facts.length === 0 ? (
            <p className="mt-2 text-[13px] text-ink-2">Sync this weekend's sessions for more detail.</p>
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
          <h2 className="mt-10 text-[18px]">Go deeper</h2>
          <ul className="mt-3 space-y-1.5 text-[14px]">
            <li><Link className="underline underline-offset-2" to={`${base}/Q/duel`}>Pole position against the runner-up, corner by corner</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/Q/cars`}>Which car is quickest where, in qualifying trim</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/R/race`}>The race: strategy, pace and tyre wear</Link></li>
            <li><Link className="underline underline-offset-2" to={`${base}/Q/track`}>What this circuit asks of a car</Link></li>
          </ul>
        </section>

        <section aria-label="Race classification">
          <h2 className="text-[18px]">Result</h2>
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
                        <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: onGround(colorOf(r.team), theme) }} />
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
