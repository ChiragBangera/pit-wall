import { compoundOf } from "@/lib/race";
import type { Neutralisation, PitStop, RaceStint } from "@/lib/types";

interface StripProps {
  order: string[];
  stints: RaceStint[];
  pits: PitStop[];
  neutralisations: Neutralisation[];
  totalLaps: number;
  retirement: Map<string, number>;
  /** Container width in CSS pixels, so text stays at its real size instead of scaling with the SVG. */
  width: number;
}

const ROW = 26;
const LEFT = 44;
const TOP = 26;

/** One row per driver: tyre stints as bars, pit stops as ticks, safety cars as shaded bands. */
export function StrategyStrip({ order, stints, pits, neutralisations, totalLaps, retirement, width }: StripProps) {
  const plot = width - LEFT - 12;
  const x = (lap: number) => LEFT + ((lap - 1) / totalLaps) * plot;
  const w = (laps: number) => (laps / totalLaps) * plot;
  const height = TOP + order.length * ROW + 24;
  const ticks = Array.from({ length: Math.floor(totalLaps / 10) + 1 }, (_, i) => i * 10).filter((l) => l > 0 && l <= totalLaps);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Tyre strategy for every driver" style={{ display: "block" }}>
      {neutralisations.map((n) => (
        <g key={`${n.kind}-${n.start_t}`}>
          <rect x={x(n.start_lap)} y={TOP - 6} width={Math.max(w(n.end_lap - n.start_lap + 1), 4)} height={order.length * ROW + 6} fill="var(--ink)" opacity="0.07" />
          <text x={x(n.start_lap) + 3} y={TOP - 10} fontSize="12" fill="var(--ink-2)">{n.kind === "RED" ? "Red flag" : n.kind}</text>
        </g>
      ))}
      {ticks.map((l) => (
        <g key={l}>
          <line x1={x(l + 1)} x2={x(l + 1)} y1={TOP - 4} y2={TOP + order.length * ROW} stroke="var(--rule)" />
          <text x={x(l + 1)} y={TOP + order.length * ROW + 16} fontSize="12" fill="var(--ink-2)" textAnchor="middle">{l}</text>
        </g>
      ))}
      <text x={LEFT + plot} y={TOP + order.length * ROW + 16} fontSize="12" fill="var(--ink-3)" textAnchor="end">lap</text>
      {order.map((driver, row) => {
        const y = TOP + row * ROW;
        return (
          <g key={driver}>
            <text x={LEFT - 8} y={y + ROW / 2} fontSize="12" fill="var(--ink)" textAnchor="end" dominantBaseline="central" fontWeight="600">{driver}</text>
            {stints
              .filter((s) => s.driver === driver)
              .map((s) => {
                const c = compoundOf(s.compound);
                const barW = w(s.laps);
                return (
                  <g key={s.stint}>
                    <title>{`${driver} stint ${s.stint}: ${c.label}${s.fresh === false ? " (used)" : ""}, laps ${s.start_lap}–${s.end_lap} (${s.laps}), tyres ${s.tyre_age_start ?? "?"} laps old at the start`}</title>
                    <rect x={x(s.start_lap)} y={y + 4} width={Math.max(barW - 1.5, 1)} height={ROW - 8} rx="2" fill={c.fill} stroke="var(--ink-3)" strokeWidth="0.6" />
                    {barW > 46 ? (
                      <text x={x(s.start_lap) + barW / 2} y={y + ROW / 2} fontSize="12" fontWeight="700" textAnchor="middle" dominantBaseline="central" fill="#16212c">{`${c.letter} ${s.laps}`}</text>
                    ) : null}
                  </g>
                );
              })}
            {pits
              .filter((p) => p.driver === driver)
              .map((p) => (
                <g key={p.lap}>
                  <title>{`${driver} pits on lap ${p.lap}${p.pit_lane_time ? `, ${p.pit_lane_time.toFixed(1)} s in the pit lane` : ""}${p.under_neutralisation ? ", under a neutralisation" : ""}`}</title>
                  <line x1={x(p.lap + 1)} x2={x(p.lap + 1)} y1={y + 1} y2={y + ROW - 1} stroke="var(--ink)" strokeWidth="2" />
                </g>
              ))}
            {retirement.has(driver) ? (
              <text x={x(retirement.get(driver)! + 1) + 5} y={y + ROW / 2} fontSize="12" fill="var(--bad)" dominantBaseline="central">out</text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
