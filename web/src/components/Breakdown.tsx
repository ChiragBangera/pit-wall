import { formatDelta } from "@/lib/format";

interface BreakdownProps {
  labels: string[];
  /** Seconds spent per stretch type for each lap. */
  times: number[][];
  /** How many windows each type is made of; the tie threshold grows with their square root. */
  counts: number[];
  names: string[];
  colors: string[];
  noise: number;
}

/**
 * Where the gap between two laps came from, by stretch type. Bars extend towards whoever was
 * quicker through that kind of stretch; a bar shorter than the timing noise is drawn as a tie.
 */
export function Breakdown({ labels, times, counts, names, colors, noise }: BreakdownProps) {
  const a = times[0];
  const b = times[1];
  if (!a || !b) return null;
  const diffs = labels.map((_, i) => (b[i] ?? 0) - (a[i] ?? 0));
  const max = Math.max(0.05, ...diffs.map(Math.abs));
  return (
    <figure aria-label={`Time difference between ${names[0]} and ${names[1]} by type of stretch`}>
      <ul className="space-y-3">
        {labels.map((label, i) => {
          const d = diffs[i] ?? 0;
          const tie = Math.abs(d) < noise * Math.sqrt(Math.max(counts[i] ?? 1, 1));
          const color = tie ? "var(--ink-3)" : d > 0 ? colors[0] : colors[1];
          const width = (Math.abs(d) / max) * 50;
          return (
            <li key={label} className="grid grid-cols-[112px_1fr_64px] items-center gap-2 text-[13px]">
              <span>{label}</span>
              <span className="relative block h-3" role="presentation">
                <span className="absolute left-1/2 top-[-3px] h-[18px] w-px bg-rule-strong" />
                <span
                  className="absolute top-0 h-3 rounded-[2px]"
                  style={{ background: color, width: `${width}%`, left: d > 0 ? "50%" : `${50 - width}%`, opacity: tie ? 0.6 : 1 }}
                />
              </span>
              <span className="text-right font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>
                {tie ? "≈ 0" : `${formatDelta(Math.abs(d), 2)}`}
              </span>
            </li>
          );
        })}
      </ul>
      <figcaption className="mt-3 flex justify-between text-[12px] text-ink-2">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: colors[1] }} />
          {`${names[1]} quicker`}
        </span>
        <span className="flex items-center gap-1.5">
          {`${names[0]} quicker`}
          <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: colors[0] }} />
        </span>
      </figcaption>
    </figure>
  );
}
