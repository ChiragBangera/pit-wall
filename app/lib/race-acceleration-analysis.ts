import type { AccelerationCornerInput, AccelerationSample } from "./acceleration-analysis";

export type CornerExitStatus =
  | "measured"
  | "apex_above_100"
  | "target_not_reached"
  | "telemetry_unavailable";

export type RaceAccelerationLapInput = {
  driver_number: number;
  is_neutralised: boolean;
  is_pit_in_lap: boolean;
  is_pit_out_lap: boolean;
  lap_number: number;
  samples: AccelerationSample[];
  tyre_compound: string | null;
};

export type CornerExitMeasurement = {
  apex_speed_kph: number | null;
  corner_key: string;
  status: CornerExitStatus;
  time_to_100_s: number | null;
};

export type RaceAccelerationLapResult = Omit<RaceAccelerationLapInput, "samples"> & {
  corners: CornerExitMeasurement[];
  telemetry_samples: number;
};

export type RaceAccelerationResult = {
  corners: Array<AccelerationCornerInput & { key: string }>;
  drivers: Array<{
    driver_number: number;
    laps: RaceAccelerationLapResult[];
  }>;
};

function validPairs(samples: AccelerationSample[]) {
  const valid = Array.from({ length: Math.max(0, samples.length - 1) }, () => true);

  for (let index = 0; index < samples.length - 1; index += 1) {
    const before = samples[index];
    const after = samples[index + 1];
    const elapsed = after.elapsed - before.elapsed;
    const acceleration = elapsed > 0 ? ((after.speed - before.speed) / 3.6) / elapsed : Number.NaN;
    valid[index] = [before, after].every((sample) =>
      Number.isFinite(sample.elapsed)
      && Number.isFinite(sample.speed)
      && sample.integrity_valid !== false
      && sample.speed >= 0
      && sample.speed <= 390
    )
      && elapsed > 0
      && elapsed <= 1.25
      && Number.isFinite(acceleration)
      && acceleration <= 32
      && acceleration >= -78;
  }

  let runStart = 0;
  for (let index = 1; index <= samples.length; index += 1) {
    const same = index < samples.length
      && samples[index].speed === samples[runStart].speed
      && samples[index].rpm === samples[runStart].rpm
      && samples[index].gear === samples[runStart].gear;
    if (same) continue;
    const end = index - 1;
    if (
      end > runStart
      && samples[end].elapsed - samples[runStart].elapsed >= 2
      && samples[runStart].speed > 30
    ) {
      for (let pair = runStart; pair < end; pair += 1) valid[pair] = false;
    }
    runStart = index;
  }

  return valid;
}

function interpolateTime(before: AccelerationSample, after: AccelerationSample, target: number) {
  const span = after.speed - before.speed;
  if (span <= 0) return null;
  const ratio = Math.min(1, Math.max(0, (target - before.speed) / span));
  return before.elapsed + (after.elapsed - before.elapsed) * ratio;
}

function cornerWindow(
  corners: AccelerationCornerInput[],
  index: number,
) {
  const corner = corners[index];
  const previous = corners[index - 1];
  const next = corners[index + 1];
  return {
    end: Math.min(1, next ? (corner.progress + next.progress) / 2 : 1),
    start: Math.max(0, previous ? (previous.progress + corner.progress) / 2 : 0),
  };
}

function measureCorner(
  samples: AccelerationSample[],
  pairIsValid: boolean[],
  corner: AccelerationCornerInput,
  window: { end: number; start: number },
): CornerExitMeasurement {
  const cornerKey = `${corner.number}${corner.letter ?? ""}`;
  const indices = samples.flatMap((sample, index) =>
    sample.progress >= window.start && sample.progress <= window.end ? [index] : []
  );
  if (indices.length < 3) {
    return { apex_speed_kph: null, corner_key: cornerKey, status: "telemetry_unavailable", time_to_100_s: null };
  }

  const usableIndices = indices.filter((index) =>
    pairIsValid[index] || (index > 0 && pairIsValid[index - 1])
  );
  if (!usableIndices.length) {
    return { apex_speed_kph: null, corner_key: cornerKey, status: "telemetry_unavailable", time_to_100_s: null };
  }

  const apexIndex = usableIndices.reduce((slowestIndex, index) =>
    samples[index].speed < samples[slowestIndex].speed ? index : slowestIndex
  );
  const apex = samples[apexIndex];
  const apexSpeed = Number(apex.speed.toFixed(1));
  if (apex.speed >= 100) {
    return indices.some((index) => samples[index].integrity_valid === false)
      ? { apex_speed_kph: null, corner_key: cornerKey, status: "telemetry_unavailable", time_to_100_s: null }
      : { apex_speed_kph: apexSpeed, corner_key: cornerKey, status: "apex_above_100", time_to_100_s: null };
  }

  let encounteredInvalidTelemetry = false;
  const finalCornerIndex = indices.at(-1)!;
  for (let index = apexIndex; index < finalCornerIndex; index += 1) {
    const before = samples[index];
    const after = samples[index + 1];
    if (!pairIsValid[index]) {
      encounteredInvalidTelemetry = true;
      continue;
    }
    if (
      !Number.isFinite(before.progress)
      || !Number.isFinite(after.progress)
      || before.progress < window.start
      || after.progress > window.end
    ) {
      encounteredInvalidTelemetry = true;
      continue;
    }
    if (before.speed < 100 && after.speed >= 100) {
      const crossing = interpolateTime(before, after, 100);
      const duration = crossing === null ? Number.NaN : crossing - apex.elapsed;
      if (duration > 0.05 && duration < 30) {
        return {
          apex_speed_kph: apexSpeed,
          corner_key: cornerKey,
          status: "measured",
          time_to_100_s: Number(duration.toFixed(4)),
        };
      }
      break;
    }
  }

  return {
    apex_speed_kph: apexSpeed,
    corner_key: cornerKey,
    status: encounteredInvalidTelemetry ? "telemetry_unavailable" : "target_not_reached",
    time_to_100_s: null,
  };
}

export function buildRaceAccelerationAnalysis(
  laps: RaceAccelerationLapInput[],
  rawCorners: AccelerationCornerInput[],
): RaceAccelerationResult {
  const corners = [...rawCorners]
    .sort((a, b) => a.progress - b.progress)
    .map((corner) => ({ ...corner, key: `${corner.number}${corner.letter ?? ""}` }));

  const byDriver = new Map<number, RaceAccelerationLapResult[]>();
  for (const lap of laps) {
    const samples = [...lap.samples].sort((a, b) => a.elapsed - b.elapsed);
    const pairIsValid = validPairs(samples);
    const result: RaceAccelerationLapResult = {
      driver_number: lap.driver_number,
      is_neutralised: lap.is_neutralised,
      is_pit_in_lap: lap.is_pit_in_lap,
      is_pit_out_lap: lap.is_pit_out_lap,
      lap_number: lap.lap_number,
      tyre_compound: lap.tyre_compound,
      telemetry_samples: samples.length,
      corners: corners.map((corner, index) =>
        measureCorner(samples, pairIsValid, corner, cornerWindow(corners, index))
      ),
    };
    const driverLaps = byDriver.get(lap.driver_number) ?? [];
    driverLaps.push(result);
    byDriver.set(lap.driver_number, driverLaps);
  }

  return {
    corners,
    drivers: [...byDriver].map(([driver_number, driverLaps]) => ({
      driver_number,
      laps: driverLaps.sort((a, b) => a.lap_number - b.lap_number),
    })),
  };
}
