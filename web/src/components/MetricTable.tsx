import { onGround, type Theme } from "@/lib/colors";
import { ScrollX } from "@/components/ScrollX";
import type { CarTeam } from "@/lib/types";

export interface Column {
  key: string;
  label: string;
  unit?: string;
  get: (team: CarTeam) => number | null;
  digits?: number;
  /** Which end is better, used to mark the best value in each column. */
  better: "high" | "low" | "none";
  note?: string;
}

/** Teams down the side, one metric per column, each with a thin bar on the column's own scale. */
export function MetricTable({ teams, columns, theme, caption }: { teams: CarTeam[]; columns: Column[]; theme: Theme; caption: string }) {
  const ranges = columns.map((c) => {
    const values = teams.map(c.get).filter((v): v is number => v != null);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  return (
    <ScrollX label={`${caption}, scrolls sideways`}>
      <table className="w-full min-w-[560px] border-collapse text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-rule-strong text-left text-ink-2">
            <th scope="col" className="py-2 pr-4 font-medium">Team</th>
            {columns.map((c) => (
              <th key={c.key} scope="col" className="py-2 pr-4 font-medium" title={c.note}>
                {c.label}
                {c.unit ? <span className="ml-1 text-ink-3">{c.unit}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.team} className="border-b border-rule">
              <th scope="row" className="whitespace-nowrap py-2 pr-4 text-left font-normal">
                <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: onGround(t.color, theme) }} />
                {t.team}
              </th>
              {columns.map((c, i) => {
                const v = c.get(t);
                const r = ranges[i]!;
                const best = v != null && c.better !== "none" && v === (c.better === "high" ? r.max : r.min);
                const width = v == null || r.max === r.min ? 0 : ((v - r.min) / (r.max - r.min)) * 100;
                return (
                  <td key={c.key} className="py-2 pr-4">
                    {v == null ? (
                      "–"
                    ) : (
                      <span className="flex items-center gap-2">
                        <span className="relative block h-1.5 w-16 bg-rule" aria-hidden>
                          <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max(width, 4)}%`, background: best ? "var(--ink)" : "var(--ink-3)" }} />
                        </span>
                        <span className={best ? "font-semibold" : ""}>{v.toFixed(c.digits ?? 0)}</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollX>
  );
}
