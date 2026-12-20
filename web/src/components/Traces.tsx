import { memo, useMemo, useRef, useState } from "react";
import { Download, ScanLine, SlidersHorizontal } from "lucide-react";
import { formatDelta } from "@/lib/format";
import { exportTraces, indexAt, inks } from "@/lib/telemetry";
import type { DuelResponse, Turn } from "@/lib/types";
import { useElementWidth } from "@/lib/use-element-width";

const channels = {
  speed: ["Speed", "km/h", 147],
  delta: ["Time delta", "s", 85],
  throttle: ["Throttle", "%", 74],
  brake: ["Brake", "on / off", 40],
  accel: ["Acceleration", "m/s²", 82],
  gear: ["Gear", "", 60],
  rpm: ["Engine", "rpm", 74],
} as const;
type Channel = keyof typeof channels;
const keys = Object.keys(channels) as Channel[];
export type Range = [number, number];
function values(data: DuelResponse, key: Channel, driver: number) {
  return key === "delta" ? data.delta[0]! : data.laps[driver]![key];
}

function layout(data: DuelResponse, width: number, range: Range, visible: Channel[]) {
  const [start, end] = range;
  const x = (s: number) => ((s - start) * width) / (end - start);
  const lo = indexAt(data, start),
    hi = indexAt(data, end);
  let top = 30;
  const plots = visible.map((key) => {
    const startY = top;
    const h = channels[key][2];
    const traces = key === "delta" ? [data.delta[0]!] : data.laps.map((l) => l[key]);
    const nums = traces.flatMap((a) => a.slice(lo, hi + 1)).filter((v) => v != null);
    const low = Math.min(...nums),
      high = Math.max(...nums);
    const step =
      key === "delta"
        ? Math.max(0.01, 10 ** Math.floor(Math.log10(Math.max(0.001, high - low))))
        : key === "speed"
          ? 50
          : key === "rpm"
            ? 2000
            : 5;
    const min =
      key === "gear"
        ? 1
        : key === "throttle" || key === "brake"
          ? 0
          : Math.floor((Number.isFinite(low) ? low : 0) / step) * step;
    const max =
      key === "gear"
        ? 8
        : key === "throttle"
          ? 100
          : key === "brake"
            ? 1
            : Math.max(min + step, Math.ceil((Number.isFinite(high) ? high : step) / step) * step);
    const y = (v: number) => startY + h - 6 - ((v - min) * (h - 12)) / (max - min);
    const ticks = key === "brake" ? [] : key === "speed" ? [min, (min + max) / 2, max] : [min, max];
    const paths = traces.map((a, j) => {
      let d = "",
        connected = false;
      for (let i = lo; i <= hi; i++) {
        const v = a[i];
        if (v == null) {
          connected = false;
          continue;
        }
        const px = x(data.s[i]!).toFixed(1),
          py = y(v).toFixed(1);
        if (key === "brake") {
          if (v)
            d += `M${px} ${startY + 5 + j * 16}h${Math.max(0.9, (width * data.step) / (end - start) + 0.2)}v12H${px}Z`;
          continue;
        }
        d += connected ? (key === "gear" ? `H${px}V${py}` : `L${px} ${py}`) : `M${px} ${py}`;
        connected = true;
      }
      return d;
    });
    top += h + 14;
    return { key, y, top: startY, h, ticks, paths };
  });
  const scale = (end - start) / (width / 70);
  const interval = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((n) => n >= scale) ?? 10000;
  const ticks = [];
  for (let t = Math.ceil(start / interval) * interval; t < end; t += interval) ticks.push(t);
  let last = -30;
  const turns = data.turns.filter((t) => {
    if (t.s >= start && t.s <= end && x(t.s) > last + 28) {
      last = x(t.s);
      return true;
    }
    return false;
  });
  return { x, plots, height: top + 16, turns, ticks, width, range };
}

type PlotLayout = ReturnType<typeof layout>;

const Plot = memo(function Plot({ plan, data, active }: { plan: PlotLayout; data: DuelResponse; active?: Turn }) {
  const { x, plots, height, turns, ticks, width } = plan;
  return (
    <svg className="plot" width={width} height={height} aria-hidden="true">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1="25" y2={height - 25} stroke="var(--rule)" strokeDasharray="2 3" />
          <text x={x(t)} y={height - 6} textAnchor={x(t) < 22 ? "start" : x(t) > width - 30 ? "end" : "middle"}>
            {t}
          </text>
        </g>
      ))}
      {active && (
        <rect
          x={x(active.start)}
          width={x(active.end) - x(active.start)}
          y={24}
          height={height - 48}
          fill="var(--link)"
          opacity=".07"
        />
      )}
      {data.sector_lines?.map((v) => (
        <line key={v} x1={x(v)} x2={x(v)} y1="22" y2={height - 25} stroke="var(--ink-3)" strokeDasharray="5 5" />
      ))}
      {turns.map((t) => (
        <g key={t.name}>
          <text
            textAnchor="middle"
            x={Math.min(width - 14, Math.max(x(t.s), 14))}
            y={15}
            style={{ fill: active === t ? "var(--link)" : undefined }}
          >
            {t.name.replace("Bend ", "B")}
          </text>
          <path d={`M${x(t.s)} 20v5`} stroke="var(--ink-3)" />
        </g>
      ))}
      {plots.map(({ key, y, top, h, ticks, paths }) => (
        <g key={key}>
          <path d={`M0 ${top - 6}H${width}`} stroke="var(--rule)" />
          {ticks.map((t) => (
            <line key={t} x1="0" x2={width} y1={y(t)} y2={y(t)} stroke="var(--rule)" opacity=".5" />
          ))}
          {key === "delta" && (
            <>
              <defs>
                <clipPath id="delta-panel">
                  <rect y={top} width={width} height={h} />
                </clipPath>
                <linearGradient
                  id="lead-fill"
                  gradientUnits="userSpaceOnUse"
                  x1="0"
                  x2="0"
                  y1={y(0) - 0.1}
                  y2={y(0) + 0.1}
                >
                  <stop stopColor={inks[0]} />
                  <stop offset="1" stopColor={inks[1]} />
                </linearGradient>
              </defs>
              <path
                d={paths[0] + `L${width} ${y(0)}H0Z`}
                fill="url(#lead-fill)"
                opacity=".2"
                clipPath="url(#delta-panel)"
              />
            </>
          )}
          {(key === "accel" || key === "delta") && y(0) >= top && y(0) <= top + h && (
            <path d={`M0 ${y(0)}H${width}`} stroke="var(--ink-3)" strokeDasharray="4 3" />
          )}
          {paths.map((d, j) => (
            <path
              key={j}
              d={d}
              fill={key === "brake" ? inks[j] : "none"}
              stroke={key === "brake" ? "none" : key === "delta" ? "var(--ink)" : inks[j]}
              strokeLinejoin="round"
              strokeWidth={key === "speed" ? 2 : 1.55}
              opacity={j === 1 ? 0.94 : 1}
            />
          ))}
        </g>
      ))}
    </svg>
  );
});

function readValue(k: Channel, v: number | null | undefined) {
  if (v == null) return "—";
  if (k === "brake") return v ? "ON" : "OFF";
  if (k === "delta") return formatDelta(v);
  return v.toFixed(k === "accel" ? 1 : 0);
}
export function Traces({
  data,
  active,
  range,
  setRange,
  cursor,
  seek,
}: {
  data: DuelResponse;
  active?: Turn;
  range: Range;
  setRange: (v: Range) => void;
  cursor: number;
  seek: (d: number) => void;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [visible, setVisible] = useState<Channel[]>(keys.filter((k) => k !== "rpm" && k !== "gear"));
  const plan = useMemo(() => layout(data, Math.max(120, width), range, visible), [data, width, range, visible]);
  const [start, end] = range;
  const drag = useRef<number | null>(null);
  const [brush, setBrush] = useState<Range | null>(null);
  const i = indexAt(data, cursor),
    cx = plan.x(data.s[i]!);
  const gap = data.delta[0]![i]!;
  const position = (e: React.PointerEvent<HTMLDivElement>) =>
    Math.min(
      end,
      Math.max(
        start,
        start + ((e.clientX - e.currentTarget.getBoundingClientRect().left) / width) * (end - start),
      ),
    );
  const bounds = [0, ...(data.sector_lines ?? []), data.length];
  return (
    <section className="panel traces" aria-label="Telemetry traces">
      <div className="panel-head">
        <h2>Lap telemetry</h2>
        <div className="zoom" role="group" aria-label="Zoom">
          <button aria-pressed={start === 0 && end === data.length} onClick={() => setRange([0, data.length])}>
            Full lap
          </button>
          {data.sector_lines &&
            bounds.slice(0, 3).map((s, j) => (
              <button
                key={s}
                aria-pressed={start === s && end === bounds[j + 1]}
                onClick={() => setRange([s, bounds[j + 1]!])}
              >
                S{j + 1}
              </button>
            ))}
        </div>
        <div className="actions">
          <details className="channels">
            <summary className="icon" title="Choose telemetry channels" aria-label="Choose telemetry channels">
              <SlidersHorizontal size={16} />
            </summary>
            <div className="flyout">
              {keys.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={visible.includes(k)}
                    disabled={visible.includes(k) && visible.length === 1}
                    onChange={() =>
                      setVisible(keys.filter((v) => (v === k ? !visible.includes(k) : visible.includes(v))))
                    }
                  />
                  {channels[k][0]}
                </label>
              ))}
            </div>
          </details>
          <button
            className="icon"
            title="Export full lap CSV"
            aria-label="Export full lap CSV"
            onClick={() => exportTraces(data)}
          >
            <Download size={17} />
          </button>
        </div>
      </div>
      <div className="traces-body">
        <div className="axis-head">
          <ScanLine size={14} />
          {Math.round(data.s[i]!)} m
        </div>
        <div
          className="plot-wrap"
          ref={ref}
          style={{ height: plan.height }}
          role="slider"
          aria-label="Track distance in metres"
          aria-valuemin={Math.round(start)}
          aria-valuemax={Math.round(end)}
          aria-valuenow={Math.round(cursor)}
          tabIndex={0}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 50 : 5;
            if (e.key === "Escape") {
              setRange([0, data.length]);
              return;
            }
            const to: Record<string, number> = {
              ArrowLeft: cursor - step,
              ArrowRight: cursor + step,
              Home: start,
              End: end,
            };
            if (to[e.key] != null) {
              e.preventDefault();
              seek(Math.min(end, Math.max(start, to[e.key]!)));
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = position(e);
            seek(position(e));
          }}
          onPointerMove={(e) => {
            const d = position(e);
            seek(d);
            if (drag.current != null) setBrush([Math.min(drag.current, d), Math.max(drag.current, d)]);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setBrush(null);
          }}
          onPointerUp={() => {
            if (brush && brush[1] - brush[0] > 40) setRange(brush);
            drag.current = null;
            setBrush(null);
          }}
          onDoubleClick={() => setRange([0, data.length])}
        >
          <Plot plan={plan} data={data} active={active} />
          <svg className="cursor" width="100%" height={plan.height} aria-hidden="true">
            {brush && (
              <rect
                x={plan.x(brush[0])}
                width={plan.x(brush[1]) - plan.x(brush[0])}
                height="100%"
                fill="var(--link)"
                opacity=".18"
              />
            )}
            <line x1={cx} x2={cx} y1="22" y2={plan.height - 23} stroke="var(--ink)" opacity=".7" />
            {plan.plots.map(
              ({ key, y }) =>
                key !== "brake" &&
                [0, 1].map((j) => {
                  const v = values(data, key, j)[i];
                  if (v == null || (key === "delta" && j)) return null;
                  return (
                    <circle
                      key={j}
                      cx={cx}
                      cy={y(v)}
                      r={3.6}
                      fill={key === "delta" ? "var(--ink)" : inks[j]}
                      stroke="var(--sheet)"
                      strokeWidth={1.3}
                    />
                  );
                }),
            )}
          </svg>
        </div>
        {plan.plots.map(({ key, top, h, ticks, y }) => (
          <div key={key} className="channel" style={{ top, height: h }}>
            <div>
              {channels[key][0]} <small>{channels[key][1]}</small>
            </div>
            <div className="readout">
              {key === "delta" ? (
                <span style={{ color: gap === 0 ? "var(--ink)" : inks[gap > 0 ? 0 : 1] }}>{formatDelta(gap)}</span>
              ) : (
                data.laps.map((l, j) => (
                  <span key={l.ref} style={{ color: inks[j] }}>
                    {readValue(key, values(data, key, j)[i])}
                  </span>
                ))
              )}
            </div>
            {ticks.map((v) => (
              <small className="tick" key={v} style={{ top: y(v) - top }}>
                {Number(v.toFixed(2))}
              </small>
            ))}
          </div>
        ))}
        <small className="distance-label">Distance · m</small>
      </div>
      <div className="plot-note">
        <span>Positive delta = {data.laps[0]!.label} ahead</span>
        <span>Drag to zoom · Double-click to reset</span>
      </div>
    </section>
  );
}
