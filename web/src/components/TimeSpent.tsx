interface TimeSpentProps {
  names: string[];
  colors: string[];
  summaries: (Record<string, number> | null)[];
}

const PARTS: { key: string; label: string; note?: string }[] = [
  { key: "pct_full", label: "Full throttle" },
  { key: "pct_part", label: "Part throttle" },
  { key: "pct_lift", label: "Off throttle", note: "No throttle and no brake. In 2026 this is largely energy harvesting." },
  { key: "pct_brake", label: "Braking", note: "Brake on/off signal only; light trail-braking is missed, so this is a slight under-count." },
];

/** Share of the lap spent in each driving state, for each lap, as comparable bars. */
const ACCEL_ROWS: { key: string; label: string }[] = [
  { key: "a100", label: "100–150 km/h" },
  { key: "a150", label: "150–200 km/h" },
  { key: "a200", label: "200–250 km/h" },
  { key: "a250", label: "250–300 km/h" },
];

export function TimeSpent({ names, colors, summaries }: TimeSpentProps) {
  if (summaries.some((s) => !s)) return null;
  const accel = ACCEL_ROWS.filter((r) => summaries.some((s) => s?.[r.key] != null));
  return (
    <>
    <table className="w-full text-[13px]">
      <caption className="sr-only">Share of lap time by driving state</caption>
      <thead>
        <tr className="text-left text-ink-2">
          <th className="py-1 font-medium" scope="col">State</th>
          {names.map((n, i) => (
            <th key={n} scope="col" className="py-1 text-right font-semibold text-ink">
              <span aria-hidden className="mr-1.5 inline-block size-2.5 rounded-sm align-middle" style={{ background: colors[i] }} />
              {n}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-rule">
        {PARTS.map((part) => (
          <tr key={part.key} title={part.note}>
            <th scope="row" className="py-2 text-left font-normal">{part.label}</th>
            {summaries.map((s, i) => {
              const v = (s?.[part.key] ?? 0) * 100;
              return (
                <td key={i} className="py-2 text-right">
                  <span className="mr-2 inline-block h-2 align-middle" style={{ width: `${v * 0.9}px`, background: colors[i], opacity: 0.85 }} aria-hidden />
                  {v.toFixed(1)}%
                </td>
              );
            })}
          </tr>
        ))}
        <tr>
          <th scope="row" className="py-2 text-left font-normal">Top speed</th>
          {summaries.map((s, i) => (
            <td key={i} className="py-2 text-right">{Math.round(s?.top_speed ?? 0)} km/h</td>
          ))}
        </tr>
        <tr>
          <th scope="row" className="py-2 text-left font-normal">Gear changes</th>
          {summaries.map((s, i) => (
            <td key={i} className="py-2 text-right">{Math.round(s?.shifts ?? 0)}</td>
          ))}
        </tr>
      </tbody>
    </table>
    {accel.length ? (
      <table className="mt-6 w-full text-[13px]">
        <caption className="mb-1 text-left text-[12px] text-ink-2" title="Indicator only: slipstream, wind and gradient move it">
          Acceleration at full throttle, m/s² (10 is about 1 g)
        </caption>
        <tbody className="divide-y divide-rule">
          {accel.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="py-2 text-left font-normal">{r.label}</th>
              {summaries.map((s, i) => (
                <td key={i} className="py-2 text-right">
                  <span className="mr-1.5 inline-block h-2.5 w-[3px] align-middle" style={{ background: colors[i] }} aria-hidden />
                  {s?.[r.key] != null ? (s[r.key] as number).toFixed(1) : "–"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    ) : null}
    </>
  );
}
