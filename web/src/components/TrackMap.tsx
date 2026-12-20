import { useMemo } from "react";
import type { DuelResponse, SessionMeta, Turn } from "@/lib/types";
import { inks } from "@/lib/telemetry";
import { useElementWidth } from "@/lib/use-element-width";

type Point = [number, number];
const height = 240;

function geometry(circuit: SessionMeta["circuit"], turns: Turn[], width: number) {
  const angle = (circuit.rotation * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const rotated = circuit.outline.map(([x, y]): Point => [x * c - y * s, -(x * s + y * c)]);
  const xs = rotated.map((p) => p[0]),
    ys = rotated.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - 74) / (x1 - x0), (height - 60) / (y1 - y0));
  const line = rotated.map(([x, y]): Point => [
    (x - (x0 + x1) / 2) * scale + width / 2,
    (y - (y0 + y1) / 2) * scale + height / 2,
  ]);
  const at = (d: number) => line[Math.round(d / 10) % line.length]!;
  const labels: Point[] = [];
  const points = turns.map((t) => {
    const [x, y] = at(t.s);
    // Choose the nearest open space that clears the racing line and earlier labels.
    let best: Point = [x, y],
      score = -Infinity;
    for (const radius of [18, 24, 32, 42]) {
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8,
          px = x + Math.cos(a) * radius,
          py = y + Math.sin(a) * radius;
        if (px < 14 || px > width - 14 || py < 12 || py > height - 12) continue;
        const clearance = (points: Point[]) =>
          Math.sqrt(points.reduce((v, p) => Math.min(v, (p[0] - px) ** 2 + (p[1] - py) ** 2), Infinity));
        const value = Math.min(16, clearance(line)) + Math.min(24, clearance(labels)) - radius * 0.34;
        if (value > score) {
          best = [px, py];
          score = value;
        }
      }
    }
    labels.push(best);
    return { x, y, lx: best[0], ly: best[1], turn: t };
  });
  return { line, at, points };
}

export function TrackMap({
  circuit,
  data,
  cursor,
  active,
  onSelect,
}: {
  circuit: SessionMeta["circuit"];
  data: DuelResponse;
  cursor: number;
  active?: Turn;
  onSelect: (turn: Turn) => void;
}) {
  const [ref, w] = useElementWidth<HTMLDivElement>();
  const width = w || 380;
  const { line, at, points } = useMemo(() => geometry(circuit, data.turns, width), [circuit, data.turns, width]);
  const [cx, cy] = at(cursor);
  const [x, y] = line[0]!;
  const segments = data.segments[0]!;
  return (
    <div className="map-grid" ref={ref}>
      <svg width={width} height={height} aria-label="Time gained around the track">
        <g fill="none" strokeLinejoin="round" strokeLinecap="round">
          <polyline points={[...line, line[0]].join(" ")} stroke="var(--paper)" strokeWidth={10} />
          <polyline points={[...line, line[0]].join(" ")} stroke="var(--track)" strokeWidth={5} />
          {segments.loss.map((v, i) => {
            if (Math.abs(v) < data.noise_floor_s) return null;
            const from = Math.floor(segments.edges[i]! / 10),
              to = Math.ceil(segments.edges[i + 1]! / 10);
            return (
              <polyline
                key={i}
                points={Array.from({ length: to - from + 1 }, (_, n) => line[(from + n) % line.length]).join(" ")}
                stroke={inks[v > 0 ? 0 : 1]}
                strokeWidth={5.5}
              />
            );
          })}
        </g>
        <g transform={`translate(${x} ${y})`}>
          <title>Start / finish</title>
          <rect x="-4" y="-6" width="8" height="12" fill="white" />
          {[0, 1, 2].map((i) => (
            <rect key={i} x={i % 2 === 0 ? -4 : 0} y={-6 + i * 4} width="4" height="4" fill="#111" />
          ))}
        </g>
        {points.map(({ x, y, lx, ly, turn }) => (
          <g key={turn.name} onClick={() => onSelect(turn)} className="map-point">
            <line x1={x} y1={y} x2={lx} y2={ly} stroke="var(--ink-3)" opacity=".4" />
            <circle cx={lx} cy={ly} r="10" fill={active === turn ? "var(--ink)" : "var(--sheet)"} />
            <text
              x={lx}
              y={ly}
              fontWeight="600"
              fontSize={12}
              dominantBaseline="central"
              textAnchor="middle"
              fill={active === turn ? "var(--on-ink)" : "var(--ink-2)"}
            >
              {turn.name.replace(/^T|Bend /, "")}
            </text>
            <circle cx={x} cy={y} r="8" fill="transparent" />
          </g>
        ))}
        <circle cx={cx} cy={cy} r="10" fill="var(--ink)" opacity=".22" pointerEvents="none" />
        <circle
          cx={cx}
          cy={cy}
          r="5"
          stroke="var(--paper)"
          strokeWidth="2"
          fill="var(--ink)"
          pointerEvents="none"
        />
      </svg>
    </div>
  );
}
