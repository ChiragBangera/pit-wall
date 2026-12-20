import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { fieldQuery } from "@/lib/api";
import type { SessionCode, TurnMetrics } from "@/lib/types";
import { formatDelta } from "@/lib/format";
import { Loading, Problem } from "./Status";
import { ScrollX } from "./ScrollX";
import { Segmented } from "./Segmented";

const columns: [keyof TurnMetrics, string, number][] = [
  ["time", "Time · s", 3],
  ["brake", "Brake before · m", 0],
  ["minimum", "Minimum · km/h", 0],
  ["throttle", "Throttle · %", 1],
  ["full", "Full after · m", 0],
  ["accel", "Exit · m/s²", 1],
  ["exit_speed", "Exit · km/h", 0],
];

export function TurnRanking({ year, round, code }: { year: number; round: number; code: SessionCode }) {
  const [basis, setBasis] = useState<"best" | "pace">("best");
  const [name, setName] = useState("");
  const [sort, setSort] = useState<keyof TurnMetrics>("time");
  const { data, error, isPending } = useQuery(fieldQuery(year, round, code, basis));
  const turn = data?.turns.find((t) => t.name === name) ?? data?.turns[0];
  const rows =
    turn?.drivers.toSorted((a, b) => {
      const x = a[sort],
        y = b[sort];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return ["time", "brake", "full"].includes(sort) ? x - y : y - x;
    }) ?? [];
  const best = turn?.drivers[0];
  return (
    <section id="ranking" data-section className="mt-6 development">
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-lg">Drivers by turn</h2>
        <Segmented
          label="Turn ranking basis"
          options={
            [
              { value: "best", label: "Fastest laps" },
              { value: "pace", label: "Clean-lap medians" },
            ] as const
          }
          value={basis}
          onChange={setBasis}
        />
      </div>
      <p className="caption">
        {basis === "best"
          ? "Each driver’s fastest verified lap."
          : "At least five green laps within 3% of each driver’s best green lap. Links open the lap nearest the median turn time."}{" "}
        Select a heading to rank by that measurement. Smaller brake distances mean later braking.
      </p>
      {isPending ? (
        <Loading what="corner times" />
      ) : error ? (
        <Problem title="Corner measurements unavailable" />
      ) : (
        <>
          <div className="turn-tabs">
            {data.turns.map((t) => (
              <button key={t.name} aria-pressed={turn === t} onClick={() => setName(t.name)}>
                {t.name}
              </button>
            ))}
          </div>
          {turn && best ? (
            <>
              <p className="caption">
                {turn.name} · {Math.round(turn.start)}–{Math.round(turn.end)} m · Times within{" "}
                {data.noise.toFixed(3)} s of the quickest are level. Brake and throttle points resolve to about 15
                m. Select a driver to compare with the fastest turn.
              </p>
              <ScrollX label="Field ranking for this turn">
                <table>
                  <thead>
                    <tr>
                      <th>Driver</th>
                      <th>Team</th>
                      <th>Laps</th>
                      <th>Gap · s</th>
                      {columns.map(([key, label]) => (
                        <th key={key}>
                          <button className={key === sort ? "text-link" : ""} onClick={() => setSort(key)}>
                            {label} {key === sort ? (["time", "brake", "full"].includes(key) ? "↑" : "↓") : ""}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const other = row === best ? turn.drivers[1] : row;
                      return (
                        <tr key={row.driver}>
                          <th>
                            {other ? (
                              <Link
                                className="text-link"
                                to={`/${year}/${round}/${code}/duel?laps=${code}:${best.driver}:${best.lap},${code}:${other.driver}:${other.lap}&turn=${encodeURIComponent(turn.name)}`}
                              >
                                {row.driver}
                                <ArrowUpRight size={13} />
                              </Link>
                            ) : (
                              row.driver
                            )}
                          </th>
                          <td>{row.team}</td>
                          <td>{row.count}</td>
                          <td>
                            {row.time - best.time < data.noise ? "Level" : formatDelta(row.time - best.time)}
                          </td>
                          {columns.map(([key, , digits]) => (
                            <td key={key}>{row[key]?.toFixed(digits) ?? "—"}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollX>
            </>
          ) : (
            <p className="caption">No drivers meet this sample requirement.</p>
          )}
        </>
      )}
    </section>
  );
}
