export type AccelerationBandKey = "0-100" | "100-200" | "200-300";

export type AccelerationSample = {
  brake: number;
  elapsed: number;
  gear: number;
  integrity_valid?: boolean;
  progress: number;
  rpm: number;
  speed: number;
  throttle: number;
};

export type AccelerationLapInput = {
  driver_number: number;
  lap_duration: number;
  lap_number: number;
  qualifying_part: number | null;
  samples: AccelerationSample[];
  tyre_compound: string | null;
};

export type AccelerationCornerInput = {
  letter?: string;
  number: number;
  progress: number;
};

export type AccelerationBandResult = {
  end_kph: number;
  event_count: number;
  key: AccelerationBandKey;
  start_kph: number;
  time_s: number | null;
};

export type AccelerationQuality = {
  degraded_segments: number;
  reasons: string[];
  score: number;
  usable_sample_share: number;
};

export type AccelerationDriverResult = {
  bands: AccelerationBandResult[];
  driver_number: number;
  lap_duration: number;
  lap_number: number;
  qualifying_part: number | null;
  quality: AccelerationQuality;
  tyre_compound: string | null;
};

export type CornerAccelerationEntry = {
  delta_s: number;
  driver_number: number;
  time_s: number;
};

export type CornerAccelerationResult = {
  band: AccelerationBandKey | null;
  coverage: number;
  entries: CornerAccelerationEntry[];
  letter: string;
  number: number;
  total_drivers: number;
};

export type AccelerationAnalysisResult = {
  corners: CornerAccelerationResult[];
  drivers: AccelerationDriverResult[];
};

type BandDefinition = {
  end: number;
  key: AccelerationBandKey;
  start: number;
};

type PairQuality = {
  degradedSegments: number;
  reasons: Set<string>;
  valid: boolean[];
};

type BandEvent = {
  endProgress: number;
  startProgress: number;
  time: number;
};

export const ACCELERATION_BANDS: BandDefinition[] = [
  { end: 100, key: "0-100", start: 0 },
  { end: 200, key: "100-200", start: 100 },
  { end: 300, key: "200-300", start: 200 },
];

function interpolateCrossing(
  before: AccelerationSample,
  after: AccelerationSample,
  speed: number,
) {
  const speedSpan = after.speed - before.speed;
  const ratio = speedSpan > 0 ? Math.min(1, Math.max(0, (speed - before.speed) / speedSpan)) : 0;
  return {
    elapsed: before.elapsed + (after.elapsed - before.elapsed) * ratio,
    progress: before.progress + (after.progress - before.progress) * ratio,
  };
}

function pairQuality(samples: AccelerationSample[]): PairQuality {
  const valid = Array.from({ length: Math.max(0, samples.length - 1) }, () => true);
  const reasons = new Set<string>();
  let degradedSegments = 0;
  let insideDegradedSegment = false;

  for (let index = 0; index < samples.length - 1; index += 1) {
    const before = samples[index];
    const after = samples[index + 1];
    const elapsed = after.elapsed - before.elapsed;
    const acceleration = elapsed > 0 ? ((after.speed - before.speed) / 3.6) / elapsed : Number.NaN;
    // Speed and timing are the only channels required to measure a speed-band
    // crossing. The F1 broadcast stream uses 104 as an "unavailable" sentinel
    // for throttle and brake, particularly during races; rejecting the speed
    // sample with those auxiliary channels would discard otherwise valid data.
    const channelsValid = [before, after].every((sample) =>
      Number.isFinite(sample.elapsed)
      && sample.speed >= 0 && sample.speed <= 390
    );
    const auxiliaryUnavailable = [before, after].some((sample) =>
      !Number.isFinite(sample.progress)
      || sample.progress < 0 || sample.progress > 1
      || sample.rpm < 0 || sample.rpm > 20_000
      || sample.gear < 0 || sample.gear > 9
      || sample.throttle < 0 || sample.throttle > 100
      || (sample.brake !== 0 && sample.brake !== 100)
    );
    const cadenceValid = elapsed > 0 && elapsed <= 1.25;
    const dynamicsValid = Number.isFinite(acceleration) && acceleration <= 32 && acceleration >= -78;
    valid[index] = channelsValid && cadenceValid && dynamicsValid;
    if (!channelsValid) reasons.add("invalid speed or position values");
    if (auxiliaryUnavailable) reasons.add("auxiliary position or pedal channels unavailable");
    if (!cadenceValid) reasons.add("telemetry timing gaps");
    if (!dynamicsValid) reasons.add("physically impossible speed changes");

    if (!valid[index] && !insideDegradedSegment) {
      degradedSegments += 1;
      insideDegradedSegment = true;
    } else if (valid[index]) insideDegradedSegment = false;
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
      reasons.add("frozen speed and RPM samples");
      degradedSegments += 1;
    }
    runStart = index;
  }

  return { degradedSegments, reasons, valid };
}

function bandEvents(
  samples: AccelerationSample[],
  quality: PairQuality,
  band: BandDefinition,
  window?: { end: number; start: number },
) {
  const events: BandEvent[] = [];
  let active: { elapsed: number; progress: number; peakSpeed: number } | null = null;

  for (let index = 0; index < samples.length - 1; index += 1) {
    const before = samples[index];
    const after = samples[index + 1];
    const inWindow = !window || (
      before.progress >= window.start
      && after.progress <= window.end
      && after.progress >= before.progress
    );
    const pairUsable = quality.valid[index]
      && inWindow
      && before.brake !== 100
      && after.brake !== 100;

    if (!pairUsable) {
      active = null;
      continue;
    }

    if (active && after.speed < active.peakSpeed - 5) active = null;

    if (!active) {
      const crossesStart = band.start === 0
        ? before.speed <= 5 && after.speed > before.speed
        : before.speed <= band.start && after.speed > band.start;
      if (crossesStart) {
        const crossing = band.start === 0
          ? { elapsed: before.elapsed, progress: before.progress }
          : interpolateCrossing(before, after, band.start);
        active = { ...crossing, peakSpeed: after.speed };
      }
    } else active.peakSpeed = Math.max(active.peakSpeed, after.speed);

    if (active && before.speed < band.end && after.speed >= band.end) {
      const crossing = interpolateCrossing(before, after, band.end);
      const time = crossing.elapsed - active.elapsed;
      if (time > 0.05 && time < 30) {
        events.push({
          endProgress: crossing.progress,
          startProgress: active.progress,
          time,
        });
      }
      active = null;
    }
  }

  return events;
}

function lapQuality(samples: AccelerationSample[], quality: PairQuality): AccelerationQuality {
  const pairCount = Math.max(1, samples.length - 1);
  const usablePairs = quality.valid.filter(Boolean).length;
  const share = usablePairs / pairCount;
  return {
    degraded_segments: quality.degradedSegments,
    reasons: [...quality.reasons],
    score: Math.round(share * 100),
    usable_sample_share: Number((share * 100).toFixed(1)),
  };
}

function midpointProgress(before: AccelerationCornerInput | undefined, after: AccelerationCornerInput | undefined) {
  if (!before || !after) return null;
  return (before.progress + after.progress) / 2;
}

export function buildAccelerationAnalysis(
  laps: AccelerationLapInput[],
  corners: AccelerationCornerInput[],
): AccelerationAnalysisResult {
  const qualityByDriver = new Map<number, PairQuality>();
  const driverResults = laps.map((lap) => {
    const quality = pairQuality(lap.samples);
    qualityByDriver.set(lap.driver_number, quality);
    return {
      bands: ACCELERATION_BANDS.map((band) => {
        const events = bandEvents(lap.samples, quality, band);
        return {
          end_kph: band.end,
          event_count: events.length,
          key: band.key,
          start_kph: band.start,
          time_s: events.length ? Math.min(...events.map((event) => event.time)) : null,
        };
      }),
      driver_number: lap.driver_number,
      lap_duration: lap.lap_duration,
      lap_number: lap.lap_number,
      qualifying_part: lap.qualifying_part,
      quality: lapQuality(lap.samples, quality),
      tyre_compound: lap.tyre_compound,
    };
  });

  const orderedCorners = [...corners].sort((a, b) => a.progress - b.progress);
  const cornerResults = orderedCorners.map((corner, cornerIndex) => {
    const previous = orderedCorners[cornerIndex - 1];
    const next = orderedCorners[cornerIndex + 1];
    const searchStart = Math.max(0, midpointProgress(previous, corner) ?? 0);
    const searchEnd = Math.min(1, midpointProgress(corner, next) ?? 1);
    const perBand = ACCELERATION_BANDS.map((band) => {
      const entries = laps.flatMap((lap) => {
        const quality = qualityByDriver.get(lap.driver_number)!;
        const cornerSamples = lap.samples.filter((sample) =>
          sample.progress >= searchStart && sample.progress <= searchEnd
        );
        if (cornerSamples.length < 3) return [];
        const apex = cornerSamples.reduce(
          (slowest, sample) => sample.speed < slowest.speed ? sample : slowest,
          cornerSamples[0],
        );
        const events = bandEvents(lap.samples, quality, band, {
          end: searchEnd,
          start: Math.max(apex.progress, searchStart),
        });
        if (!events.length) return [];
        return [{
          driver_number: lap.driver_number,
          time_s: Math.min(...events.map((event) => event.time)),
        }];
      });
      return { band, entries };
    }).sort((a, b) =>
      b.entries.length - a.entries.length
      || a.band.start - b.band.start
    )[0];
    const ranked = [...perBand.entries].sort((a, b) => a.time_s - b.time_s);
    const leader = ranked[0]?.time_s ?? 0;
    return {
      band: ranked.length >= 2 ? perBand.band.key : null,
      coverage: ranked.length,
      entries: ranked.length >= 2
        ? ranked.map((entry) => ({ ...entry, delta_s: entry.time_s - leader }))
        : [],
      letter: corner.letter ?? "",
      number: corner.number,
      total_drivers: laps.length,
    };
  });

  return { corners: cornerResults, drivers: driverResults };
}
