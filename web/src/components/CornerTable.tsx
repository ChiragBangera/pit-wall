import { formatDelta } from "@/lib/format";
import { ScrollX } from "@/components/ScrollX";
import type { CircuitWindow, WindowComparison, WindowMetrics } from "@/lib/types";

interface CornerTableProps {
  windows: CircuitWindow[];
  comparison: WindowComparison[];
  metrics: WindowMetrics[];
  names: string[];
  colors: string[];
  noise: number;
  activeWindow: number | null;
  onActive: (index: number | null) => void;
}

const num = (v: number | null | undefined, digits = 0) => (v == null ? "–" : v.toFixed(digits));

function Pair({ a, b, colors, unit = "" }: { a: string; b: string; colors: string[]; unit?: string }) {
  return (
    <span className="inline-flex gap-3">
      <span style={{ borderColor: colors[0] }} className="min-w-[3.2ch] border-l-[3px] pl-1.5 text-right">{a}</span>
      <span style={{ borderColor: colors[1] }} className="min-w-[3.2ch] border-l-[3px] pl-1.5 text-right">{b}</span>
      {unit ? <span className="text-ink-3">{unit}</span> : null}
    </span>
  );
}

/** Every stretch of the lap with who gained and the measured differences behind it. */
export function CornerTable({ windows, comparison, metrics, names, colors, noise, activeWindow, onActive }: CornerTableProps) {
  const [ma, mb] = metrics;
  if (!ma || !mb) return null;
  const byWindow = new Map(comparison.map((c) => [c.window, c]));
  const at = (m: WindowMetrics, key: string, i: number) => m[key]?.[i] ?? null;
  const max = Math.max(0.05, ...comparison.map((c) => Math.abs(c.delta_time ?? 0)));

  return (
    <ScrollX label="Corner by corner table, scrolls sideways">
      <p className="mb-2 text-[12px] text-ink-2">
        Each column lists{" "}
        <span className="mr-1 inline-block h-2.5 w-[3px] align-middle" style={{ background: colors[0] }} aria-hidden />
        <span className="font-semibold text-ink">{names[0]}</span> then{" "}
        <span className="mr-1 inline-block h-2.5 w-[3px] align-middle" style={{ background: colors[1] }} aria-hidden />
        <span className="font-semibold text-ink">{names[1]}</span>.
      </p>
      <table className="w-full min-w-[760px] border-collapse text-[13px]">
        <caption className="sr-only">Corner by corner comparison of {names.join(" and ")}</caption>
        <thead>
          <tr className="border-b border-rule-strong text-left text-ink-2">
            <th scope="col" className="py-2 pr-3 font-medium">Stretch</th>
            <th scope="col" className="w-[230px] py-2 pr-3 font-medium">Time gained</th>
            <th scope="col" className="py-2 pr-3 font-medium">Brake point, m before apex</th>
            <th scope="col" className="py-2 pr-3 font-medium">Slowest speed / top speed, km/h</th>
            <th scope="col" className="py-2 pr-3 font-medium">Full throttle, m after apex</th>
            <th scope="col" className="py-2 font-medium">What differed</th>
          </tr>
        </thead>
        <tbody>
          {windows.map((w, row) => {
            const c = byWindow.get(w.index);
            const d = c?.delta_time ?? null;
            const tie = d == null || Math.abs(d) < noise;
            const bar = d == null ? 0 : (Math.abs(d) / max) * 100;
            const i = row;
            const corner = w.kind === "corner";
            const active = activeWindow === w.index;
            return (
              <tr
                key={w.index}
                onMouseEnter={() => onActive(w.index)}
                onMouseLeave={() => onActive(null)}
                onFocus={() => onActive(w.index)}
                onBlur={() => onActive(null)}
                tabIndex={0}
                className={`border-b border-rule align-middle outline-offset-[-2px] ${active ? "bg-sheet" : ""} ${corner ? "" : "text-ink-2"}`}
              >
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  <span className={corner ? "font-semibold text-ink" : ""}>{w.name}</span>
                  {corner && w.speed_class ? <span className="ml-2 text-[12px] text-ink-3">{`${w.speed_class}, ${Math.round(w.median_apex_speed ?? 0)} km/h`}</span> : null}
                </th>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-2">
                    <span className="relative block h-2 w-[110px]" aria-hidden>
                      <span className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-rule-strong" />
                      <span
                        className="absolute top-0 h-2 rounded-[2px]"
                        style={{ width: `${bar / 2}%`, left: (d ?? 0) > 0 ? "50%" : `${50 - bar / 2}%`, background: tie ? "var(--ink-3)" : (d ?? 0) > 0 ? colors[0] : colors[1], opacity: tie ? 0.5 : 1 }}
                      />
                    </span>
                    <span className="min-w-[8ch] font-semibold" style={{ color: tie ? "var(--ink-3)" : undefined }}>
                      {tie ? "tie" : `${(d ?? 0) > 0 ? names[0] : names[1]} ${formatDelta(Math.abs(d ?? 0), 3).replace("+", "")}`}
                    </span>
                  </span>
                </td>
                <td className="py-2 pr-3">
                  {corner ? <Pair a={num(at(ma, "brake_point_m", i))} b={num(at(mb, "brake_point_m", i))} colors={colors} /> : "–"}
                </td>
                <td className="py-2 pr-3">
                  {corner ? (
                    <Pair a={num(at(ma, "v_min", i))} b={num(at(mb, "v_min", i))} colors={colors} />
                  ) : (
                    <Pair a={num(at(ma, "v_max", i))} b={num(at(mb, "v_max", i))} colors={colors} />
                  )}
                </td>
                <td className="py-2 pr-3">
                  {corner ? <Pair a={num(at(ma, "full_m", i))} b={num(at(mb, "full_m", i))} colors={colors} /> : "–"}
                </td>
                <td className="py-2 text-[12px] text-ink-2">{c?.significant && c.facts.length ? c.facts.map((f) => f.text).join("; ") : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}
