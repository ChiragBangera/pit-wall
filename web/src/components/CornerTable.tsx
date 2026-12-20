import { ChevronLeft, ChevronRight, Crosshair } from "lucide-react";
import { memo, useState } from "react";
import type { DuelResponse, Turn, TurnMetrics } from "@/lib/types";
import { gain, inks } from "@/lib/telemetry";
import { ScrollX } from "./ScrollX";

const metrics: [keyof TurnMetrics, string, string, number][] = [
  ["time", "Turn time", "s", 3],
  ["brake", "Brake before turn", "m", 0],
  ["minimum", "Minimum speed", "km/h", 0],
  ["throttle", "Mean throttle", "%", 1],
  ["full", "Full throttle after turn", "m", 0],
  ["accel", "Exit acceleration", "m/s²", 1],
  ["exit_speed", "Exit speed", "km/h", 0],
];

function winner(t: Turn, data: DuelResponse) {
  const dt = gain(t);
  const tie = Math.abs(dt) < data.noise_floor_s;
  const j = dt > 0 ? 0 : 1;
  return (
    <span className="winner" style={{ color: tie ? "var(--ink-2)" : inks[j] }}>
      {tie ? "Within noise" : `${data.laps[j]!.label}  ${Math.abs(dt).toFixed(3)} s`}
    </span>
  );
}

function observation(t: Turn, data: DuelResponse) {
  const a = t.values[0]!,
    b = t.values[1]!;
  const label = (d: number) => data.laps[d > 0 ? 0 : 1]!.label;
  const brake = a.brake != null && b.brake != null ? b.brake - a.brake : null;
  const full = a.full != null && b.full != null ? b.full - a.full : null;
  if (brake != null && Math.abs(brake) >= 15)
    return `${label(brake)} braked about ${Math.round(Math.abs(brake))} m later.`;
  if (full != null && Math.abs(full) >= 15)
    return `${label(full)} reached full throttle about ${Math.round(Math.abs(full))} m earlier.`;
  const v = a.minimum - b.minimum;
  if (Math.abs(v) >= 3) return `${label(v)} carried ${Math.round(Math.abs(v))} km/h more minimum speed.`;
  if (brake != null) return "Brake points are within the 15 m resolution band.";
  return "No clear difference in braking point or minimum speed.";
}

export function Inspector({ turn, data, select }: { turn: Turn; data: DuelResponse; select: (t: Turn) => void }) {
  const index = data.turns.indexOf(turn);
  const split = (part: "entry" | "exit") => {
    const d = turn.values[1]![part] - turn.values[0]![part];
    if (Math.abs(d) < data.noise_floor_s) return <span>Level</span>;
    const j = d > 0 ? 0 : 1;
    return (
      <span style={{ color: inks[j] }}>
        {data.laps[j]!.label} {Math.abs(d).toFixed(3)} s
      </span>
    );
  };
  const step = (n: number) => select(data.turns[(index + n + data.turns.length) % data.turns.length]!);
  return (
    <section className="panel inspector">
      <div className="panel-head">
        <h2>Corner detail</h2>
        <div className="turn-picker">
          <button className="icon" aria-label="Previous corner" onClick={() => step(-1)}>
            <ChevronLeft size={16} />
          </button>
          <label>
            {turn.name}
            <select
              aria-label="Corner"
              value={index}
              onChange={(e) => select(data.turns[Number(e.target.value)]!)}
            >
              {data.turns.map((t, i) => (
                <option key={t.name} value={i}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <button className="icon" aria-label="Next corner" onClick={() => step(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
        <button className="icon" title="Zoom to corner" aria-label="Zoom to corner" onClick={() => select(turn)}>
          <Crosshair size={16} />
        </button>
      </div>
      <div className="inspect-body">
        <div className="turn-result">
          <span>
            {Math.round(turn.start)}–{Math.round(turn.end)} m
          </span>
          {winner(turn, data)}
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Measurement</th>
              {data.laps.map((l, i) => (
                <th scope="col" key={l.ref} style={{ color: inks[i] }}>
                  {l.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map(([key, label, unit, digits]) => (
              <tr key={key}>
                <th scope="row">
                  {label} <small>{unit}</small>
                </th>
                {turn.values.map((v, j) => (
                  <td key={j}>{v[key]?.toFixed(digits) ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="split-readout">
          <span>Entry {split("entry")}</span>
          <span>Exit {split("exit")}</span>
        </div>
        <p>{observation(turn, data)}</p>
      </div>
    </section>
  );
}

export const CornerTable = memo(function CornerTable({
  data,
  select,
}: {
  data: DuelResponse;
  select: (turn: Turn) => void;
}) {
  const [ranked, setRanked] = useState(false);
  const rows = ranked ? data.turns.toSorted((a, b) => Math.abs(gain(b)) - Math.abs(gain(a))) : data.turns;
  return (
    <section className="panel corners">
      <div className="panel-head">
        <h2>Corner comparison</h2>
        <div className="zoom">
          <button aria-pressed={!ranked} onClick={() => setRanked(false)}>
            Track order
          </button>
          <button aria-pressed={ranked} onClick={() => setRanked(true)}>
            Largest gaps
          </button>
        </div>
      </div>
      <div className="table-body">
        <p className="caption">
          {data.laps.map((l, i) => (
            <b key={l.ref} style={{ color: inks[i] }}>
              {l.label}{" "}
            </b>
          ))}{" "}
          · Select a turn to inspect the traces. Times within ±{data.noise_floor_s.toFixed(3)} s are level.
        </p>
        <ScrollX label="Corner comparison by driver">
          <table>
            <thead>
              <tr>
                <th>Turn</th>
                <th>Quicker by</th>
                {metrics.slice(1).map(([k, label, unit]) => (
                  <th key={k}>
                    {label} <small>{unit}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.name} onClick={() => select(t)}>
                  <th scope="row">
                    <button className="text-link">{t.name}</button>
                  </th>
                  <td>{winner(t, data)}</td>
                  {metrics.slice(1).map(([key, , , digits]) => (
                    <td key={key}>
                      {t.values.map((v, j) => (
                        <span className="pair" key={j} style={{ borderColor: inks[j] }}>
                          {v[key]?.toFixed(digits) ?? "—"}
                        </span>
                      ))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
        <p className="caption">
          Each zone runs up to 180 m before and 150 m after the turn marker, clipped halfway to neighbouring turns.
          Entry and exit times split at this marker. Brake distance uses the first off-to-on change before the
          marker. Full throttle starts at 98% with brake off. Distances within 15 m are hard to distinguish.
        </p>
        <p className="caption">
          Mean throttle is time-weighted. Exit acceleration uses the change in speed squared over the first 100 m
          after the marker. A dash means no transition, missing data or too short an exit. The acceleration trace
          averages over 100 m centred on the cursor.
        </p>
      </div>
    </section>
  );
});
