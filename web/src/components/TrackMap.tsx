import { useMemo } from "react";
import type { Corner } from "@/lib/types";

interface TrackMapProps {
  outline: [number, number][];
  rotation: number;
  corners: Corner[];
  /** Time lost by the second lap per stretch; positive = first lap gained. */
  segments?: { edges: number[]; loss: number[] };
  colors?: [string, string];
  /** Stretches closer than this (seconds) are drawn neutral. */
  tie?: number;
  cursorS?: number | null;
  /** A stretch to call out (distance range in metres), e.g. the table row under the pointer. */
  highlight?: { start: number; end: number } | null;
  label: string;
}

const OUTLINE_STEP_M = 10;

function rotate(points: [number, number][], degrees: number): [number, number][] {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return points.map(([x, y]) => [x * c - y * s, -(x * s + y * c)]);
}

export function TrackMap({ outline, rotation, corners, segments, colors, tie = 0.02, cursorS, highlight, label }: TrackMapProps) {
  const geometry = useMemo(() => {
    const pts = rotate(outline, rotation);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = 70;
    const box = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    const cornerPoints = rotate(
      corners.map((c) => [c.x, c.y] as [number, number]),
      rotation,
    ).map(([x, y], i) => {
      const dx = x - centre.x;
      const dy = y - centre.y;
      const len = Math.hypot(dx, dy) || 1;
      const push = Math.max(box.w, box.h) * 0.035;
      return { corner: corners[i]!, x: x + (dx / len) * push, y: y + (dy / len) * push };
    });
    return { pts, box, cornerPoints };
  }, [outline, rotation, corners]);

  const { pts, box, cornerPoints } = geometry;
  const n = pts.length;
  const toPath = (from: number, to: number) => {
    const first = Math.floor(from / OUTLINE_STEP_M);
    const last = Math.ceil(to / OUTLINE_STEP_M);
    const parts: string[] = [];
    for (let i = first; i <= last; i++) {
      const p = pts[i % n]!;
      parts.push(`${i === first ? "M" : "L"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`);
    }
    return parts.join("");
  };
  const fullPath = `${toPath(0, (n - 1) * OUTLINE_STEP_M)}Z`;
  const stroke = Math.max(box.w, box.h) * 0.011;

  const cursor = cursorS != null ? pts[Math.round(cursorS / OUTLINE_STEP_M) % n] : null;
  const start = pts[0]!;
  const next = pts[1]!;
  const tangent = Math.atan2(next[1] - start[1], next[0] - start[0]);

  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="img" aria-label={label} style={{ width: "100%", height: "auto", display: "block" }}>
      <path d={fullPath} fill="none" stroke="var(--rule-strong)" strokeWidth={stroke * 1.9} strokeLinejoin="round" strokeLinecap="round" />
      {segments && colors ? (
        segments.loss.map((loss, i) => {
          const a = segments.edges[i] ?? 0;
          const b = segments.edges[i + 1] ?? a;
          const neutral = Math.abs(loss) < tie;
          const color = neutral ? "var(--ink-3)" : loss > 0 ? colors[0] : colors[1];
          return <path key={i} d={toPath(a, b)} fill="none" stroke={color} strokeWidth={stroke} strokeLinejoin="round" opacity={neutral ? 0.55 : 1} />;
        })
      ) : (
        <path d={fullPath} fill="none" stroke="var(--ink-2)" strokeWidth={stroke} strokeLinejoin="round" />
      )}
      <line
        x1={start[0] - Math.sin(tangent) * stroke * 1.6}
        y1={start[1] + Math.cos(tangent) * stroke * 1.6}
        x2={start[0] + Math.sin(tangent) * stroke * 1.6}
        y2={start[1] - Math.cos(tangent) * stroke * 1.6}
        stroke="var(--ink)"
        strokeWidth={stroke * 0.35}
      />
      {cornerPoints.map(({ corner, x, y }) => (
        <text key={corner.number} x={x} y={y} fontSize={stroke * 2.2} fill="var(--ink-2)" textAnchor="middle" dominantBaseline="central" style={{ fontWeight: 600 }}>
          {corner.number}
        </text>
      ))}
      {highlight ? (
        <path d={toPath(highlight.start, highlight.end)} fill="none" stroke="var(--ink)" strokeWidth={stroke * 2.4} strokeLinecap="round" strokeLinejoin="round" opacity={0.28} />
      ) : null}
      {cursor ? <circle cx={cursor[0]} cy={cursor[1]} r={stroke * 1.25} fill="var(--ink)" stroke="var(--sheet)" strokeWidth={stroke * 0.4} /> : null}
    </svg>
  );
}
