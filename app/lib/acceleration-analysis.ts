export type AccelerationSample = {
  brake: number;
  elapsed: number;
  gear: number;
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

export function buildAccelerationAnalysis(
  _laps: AccelerationLapInput[],
  _corners: AccelerationCornerInput[],
) {
  void _laps;
  void _corners;
  return { corners: [], drivers: [] };
}
