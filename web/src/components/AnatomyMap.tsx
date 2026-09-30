import { useMemo } from "react";
import { sequential } from "@/lib/ramp";
import type { Theme } from "@/lib/colors";
import type { Corner } from "@/lib/types";

export type Layer = "speed" | "gear" | "braking" | "throttle";

interface Props {
  outline: [number, number][];
  rotation: number;
  corners: Corner[];
  values: number[];
  layer: Layer;
  range: [number, number];
  theme: Theme;
  highlight?: { start: number; end: number } | null;
  sectorLines?: [number, number] | null;
  label: string;
}

const STEP = 10;

function rotate(points: [number, number][], degrees: number): [number, number][] {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return points.map(([x, y]) => [x * c - y * s, -(x * s + y * c)]);
}

/** The circuit drawn as a thick line coloured by what the cars do at each point of it. */
export function AnatomyMap({ outline, rotation, corners, values, layer, range, theme, highlight, sectorLines, label }: Props) {
  const geometry = useMemo(() => {
    const pts = rotate(outline, rotation);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const pad = 120;
    const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
    const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    const labels = rotate(corners.map((c) => [c.x, c.y] as [number, number]), rotation).map(([x, y], i) => {
      const dx = x - centre.x;
      const dy = y - centre.y;
      const len = Math.hypot(dx, dy) || 1;
      const push = Math.max(box.w, box.h) * 0.045;
      return { corner: corners[i]!, x: x + (dx / len) * push, y: y + (dy / len) * push };
    });
    return { pts, box, labels };
  }, [outline, rotation, corners]);

  const { pts, box, labels } = geometry;
  const n = pts.length;
  const stroke = Math.max(box.w, box.h) * 0.014;
  const hue = layer === "braking" || layer === "throttle" ? "orange" : "blue";
  const color = (v: number) => sequential(layer === "throttle" ? "blue" : hue, (v - range[0]) / Math.max(range[1] - range[0], 1e-6), theme);
  const at = (s: number) => pts[Math.min(n - 1, Math.max(0, Math.round(s / STEP)))]!;

  const path = (from: number, to: number) => {
    const a = Math.floor(from / STEP);
    const b = Math.ceil(to / STEP);
    return Array.from({ length: b - a + 1 }, (_, i) => {
      const p = pts[(a + i) % n]!;
      return `${i === 0 ? "M" : "L"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    }).join("");
  };

  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="img" aria-label={label} style={{ width: "100%", height: "auto", display: "block" }}>
      {pts.map((p, i) => {
        const q = pts[(i + 1) % n]!;
        return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={color(values[i] ?? range[0])} strokeWidth={stroke * 1.7} strokeLinecap="round" />;
      })}
      {highlight ? <path d={path(highlight.start, highlight.end)} fill="none" stroke="var(--ink)" strokeWidth={stroke * 2.6} strokeLinecap="round" strokeLinejoin="round" opacity="0.35" /> : null}
      {sectorLines?.map((s, i) => {
        const p = at(s);
        return (
          <g key={i}>
            <circle cx={p[0]} cy={p[1]} r={stroke * 1.4} fill="var(--sheet)" stroke="var(--ink)" strokeWidth={stroke * 0.3} />
            <text x={p[0]} y={p[1]} fontSize={stroke * 1.7} textAnchor="middle" dominantBaseline="central" fill="var(--ink)" fontWeight="700">{`S${i + 2}`}</text>
          </g>
        );
      })}
      {labels.map(({ corner, x, y }) => (
        <text key={corner.number} x={x} y={y} fontSize={stroke * 2.6} fill="var(--ink)" textAnchor="middle" dominantBaseline="central" style={{ fontWeight: 600 }}>
          {corner.number}
        </text>
      ))}
    </svg>
  );
}
