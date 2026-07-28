import type { AccelerationCornerInput, AccelerationSample } from "./acceleration-analysis";

export type RaceAccelerationLapInput = {
  driver_number: number;
  is_neutralised: boolean;
  is_pit_in_lap: boolean;
  is_pit_out_lap: boolean;
  lap_number: number;
  samples: AccelerationSample[];
  tyre_compound: string | null;
};

export function buildRaceAccelerationAnalysis(
  _laps: RaceAccelerationLapInput[],
  _corners: AccelerationCornerInput[],
) {
  void _laps;
  void _corners;
  return { corners: [], drivers: [] };
}
