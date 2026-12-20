/** Shapes served by the engine API (see engine/src/f1engine/api/app.py). */

export type SessionCode = "FP1" | "FP2" | "FP3" | "SQ" | "S" | "Q" | "R";

export interface ScheduleEvent {
  round: number;
  name: string;
  location: string;
  country: string;
  date: string;
  format: string;
  sessions: {
    code: SessionCode;
    name: string;
    start: string;
    available_at: string;
    no_laps_retry_at?: string;
  }[];
  available: SessionCode[];
}

export interface DriverInfo {
  abbr: string;
  number: string;
  name: string;
  team: string;
  color: string | null;
  position: number | null;
  classified: string | null;
  grid: number | null;
  status: string | null;
  points: number | null;
  q1: number | null;
  q2: number | null;
  q3: number | null;
  time: number | null;
}

export interface Corner {
  number: number;
  letter: string;
  s: number;
  x: number;
  y: number;
  angle: number;
  offset_m: number;
}

export interface SessionQuality {
  laps_total: number;
  laps_clean: number;
  clean_good_or_ok_share: number;
  best_laps_good_or_ok_share: number;
  median_abs_residual_s: number;
  drivers_with_position: number;
  /** Laps in the timing feed; `laps_total` is how many of them have aligned telemetry. */
  timing_laps?: number;
}

export interface Coverage {
  aligned_laps: number | null;
  timing_laps: number | null;
}

export interface SessionMeta {
  year: number;
  round: number;
  code: SessionCode;
  name: string;
  event: { name: string; official_name: string; location: string; country: string };
  date: string | null;
  total_laps: number | null;
  drivers: DriverInfo[];
  circuit: {
    key: string;
    length: number;
    rotation: number;
    sector_lines: [number, number] | null;
    outline: [number, number][];
    corners: Corner[];
  };
  quality: SessionQuality;
}

export interface LapRow {
  driver: string;
  lap: number;
  team: string;
  compound: string | null;
  tyre_life: number | null;
  lap_time: number | null;
  quality: string;
  timing_valid: boolean;
  comparable: boolean;
  clean: boolean;
  pit_in: boolean;
  pit_out: boolean;
  track_status: string;
}

export interface LapsResponse {
  count: number;
  columns: Record<string, (string | number | boolean | null)[]>;
}

export interface DuelLap {
  ref: string;
  /** Unambiguous name for this lap: the driver, or driver plus session and lap when a driver appears twice. */
  label: string;
  session: string;
  driver: string;
  name: string | null;
  team: string;
  color: string | null;
  lap: number;
  lap_time: number;
  compound: string | null;
  tyre_life: number | null;
  track_status: string;
  quality: string;
  retime_residual_s: number | null;
  comparable: boolean;
  source: string;
  sectors: (number | null)[];
  accel: (number | null)[];
  weather: { air: number | null; track: number | null; rain: boolean } | null;
  speed: (number | null)[];
  throttle: (number | null)[];
  brake: number[];
  gear: number[];
  rpm: (number | null)[];
  t: number[];
  x: (number | null)[];
  y: (number | null)[];
}

export type Job = [number,number,string];
export interface Archive {
  years: number[];
  latest: [number,number,SessionCode] | null;
  pending: number;
  active: Job | null;
  failed: Job[];
  enabled: boolean;
}

export interface TurnMetrics {
  time:number;
  entry:number;
  exit:number;
  minimum:number;
  exit_speed:number;
  brake:number|null;
  full:number|null;
  throttle:number|null;
  accel:number|null;
}

export interface Turn {
  name:string;
  s:number;
  start:number;
  end:number;
  values:TurnMetrics[];
}

export interface DuelResponse {
  turns: Turn[];
  sector_lines: [number,number] | null;
  year: number;
  round: number;
  length: number;
  step: number;
  s: number[];
  laps: DuelLap[];
  delta: number[][];
  segments: { edges: number[]; loss: number[] }[];
  /** Differences below this over a 100 m stretch cannot be told from timestamp jitter. */
  noise_floor_s: number;
  analysis: DuelAnalysis | null;
}

export interface CircuitWindow {
  index: number;
  kind: "corner" | "straight";
  start: number;
  end: number;
  apex: number | null;
  corners: number[];
  name: string;
  speed_class: "slow" | "medium" | "fast" | null;
  median_apex_speed: number | null;
}

export interface WindowFact {
  kind: string;
  text: string;
}

export interface WindowComparison {
  window: number;
  name: string;
  kind: "corner" | "straight";
  /** Seconds the second lap took minus the first, in this window. Positive: the first lap gained. */
  delta_time: number | null;
  significant: boolean;
  facts: WindowFact[];
  gainer?: string;
  loser?: string;
  sentence?: string | null;
  entry_delta?: number | null;
  exit_delta?: number | null;
}

/** Per-window values for one lap, one array per metric (index = window position). */
export type WindowMetrics = Record<string, (number | null)[]>;

export interface DuelAnalysis {
  windows: CircuitWindow[];
  context: { like_for_like: boolean; reasons: string[] };
  comparison: WindowComparison[];
  breakdown: { labels: string[]; times: number[][]; counts: number[] };
  headline: string;
  metrics: WindowMetrics[];
  summaries: (Record<string, number> | null)[];
}

export interface CarMember {
  driver: string;
  laps: number[];
  lap_time: number;
  median_lap_time: number;
  times: number[];
  top_speed: number | null;
}

export interface CarTeam {
  team: string;
  color: string | null;
  drivers: string[];
  counted: string[];
  lap_time: number;
  /** Seconds spent on straights, slow, medium and fast corners. */
  times: number[];
  top_speed: number | null;
  traps: { i1: number | null; i2: number | null; fl: number | null; st: number | null };
  corner_speed: { slow: number | null; medium: number | null; fast: number | null; all: number | null };
  shares: { full: number | null; part: number | null; lift: number | null; brake: number | null };
  v_fall: number | null;
  shifts: number | null;
  /** Median full-throttle acceleration (m/s²) by speed band, keyed by the band's lower speed in km/h. */
  accel: Record<"60" | "100" | "150" | "200" | "250" | "300", number | null>;
  members: CarMember[];
  gap: number;
  /** Seconds slower than the reference team in each kind of stretch (negative: quicker). */
  vs_reference: number[];
}

export interface CarsResponse {
  basis: "best" | "median";
  labels: string[];
  reference_team: string | null;
  teams: CarTeam[];
  noise_floor_s: number | null;
  coverage: Coverage;
}

export interface RaceLaps {
  driver: string[];
  lap: number[];
  lap_time: (number | null)[];
  position: (number | null)[];
  gap: (number | null)[];
  compound: (string | null)[];
  tyre_life: (number | null)[];
  stint: (number | null)[];
  pit_in: boolean[];
  pit_out: boolean[];
  track_status: string[];
  deleted: boolean[];
  track_temp: (number | null)[];
}

export interface RaceStint {
  driver: string;
  stint: number;
  compound: string | null;
  fresh: boolean | null;
  start_lap: number;
  end_lap: number;
  laps: number;
  tyre_age_start: number | null;
}

export interface PitStop {
  driver: string;
  lap: number;
  pit_lane_time: number | null;
  stationary: number | null;
  official_pit_lane: number | null;
  compound_from: string | null;
  compound_to: string | null;
  position_before: number | null;
  position_after: number | null;
  under_neutralisation: boolean;
}

export interface Neutralisation {
  kind: "SC" | "VSC" | "RED";
  start_t: number;
  end_t: number;
  start_lap: number;
  end_lap: number;
}

export interface Degradation {
  driver: string;
  stint: number;
  compound: string | null;
  n_clean: number;
  slope: number | null;
  slope_low?: number;
  slope_high?: number;
  slope_fuel_corrected?: number;
  slope_fuel_low?: number;
  slope_fuel_high?: number;
  span?: number;
}

export interface PaceRow {
  driver: string;
  team: string;
  laps: number;
  median: number;
  median_fuel_corrected: number;
  best: number;
}

export interface RaceResponse {
  total_laps: number;
  rainy: boolean;
  fuel_effect_s_per_lap: number;
  laps: RaceLaps;
  stints: RaceStint[];
  pit_stops: PitStop[];
  neutralisations: Neutralisation[];
  overtakes: Record<string, number>;
  overtake_events: { driver: string; count: number; t: number; lap: number }[];
  degradation: Degradation[];
  pace: PaceRow[];
  official_stops_published: number;
  drivers: Pick<DriverInfo, "abbr" | "number" | "name" | "team" | "color" | "position" | "classified" | "grid" | "status" | "points">[];
  event: { name: string; official_name: string; location: string; country: string };
  session: string;
}

export interface TrackRow {
  window: number;
  name: string;
  kind: "corner" | "straight";
  class: "slow" | "medium" | "fast" | null;
  start: number;
  end: number;
  length: number;
  v_min?: number | null;
  v_max?: number | null;
  brake_point_m?: number | null;
  brake_time?: number | null;
  decel_ms2?: number | null;
  full_m?: number | null;
  gear_apex?: number | null;
  time?: number | null;
  lift_time?: number | null;
  spread?: number;
  best_team?: string;
  best_time?: number;
  worst_team?: string;
}

export interface TrackResponse {
  session: SessionCode;
  sessions: SessionCode[];
  event: { name: string; location: string; country: string };
  length: number;
  sector_lines: [number, number] | null;
  outline: [number, number][];
  rotation: number;
  corners: Corner[];
  windows: CircuitWindow[];
  profile: { step: number; speed: number[]; throttle: number[]; brake: number[]; gear: number[] } | null;
  facts: {
    length_m: number;
    corners: number;
    full_throttle_share: number | null;
    braking_share: number | null;
    top_speed: number | null;
    average_speed: number | null;
    gear_changes: number | null;
    slowest_corner: { name: string; speed: number } | null;
    fastest_corner: { name: string; speed: number } | null;
    longest_straight: { name: string; length: number } | null;
    best_lap: number | null;
  };
  table: TrackRow[];
  teams_compared: number;
  coverage: Coverage;
}

export interface SeasonResult {
  code: string;
  number: string;
  name: string;
  team: string;
  position: number;
  grid: number;
  points: number;
  status: string;
  laps: number;
}

export interface SeasonRound {
  round: number;
  name: string;
  date: string;
  country: string;
  done: boolean;
  race?: SeasonResult[];
  sprint?: { code: string; position: number; grid: number; points: number }[];
  quali?: { code: string; team: string; position: number; best: number | null; gap_pct: number | null }[];
  pace?: { code: string; team: string; median: number; gap_pct: number; laps: number }[];
  driver_points?: Record<string, number>;
  driver_wins?: Record<string, number>;
  team_points?: Record<string, number>;
}

export interface SeasonResponse {
  year: number;
  updated: string;
  drivers: { code: string; number: string; name: string; team: string; color: string | null }[];
  team_colors: Record<string, string | null>;
  rounds: SeasonRound[];
}
