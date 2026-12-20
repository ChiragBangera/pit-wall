"""Turn a loaded session into verified laps and distance-aligned samples.

The telemetry clock is good to roughly +/-0.1 s per lap, but official lap and
sector times are exact. So telemetry supplies the *shape* of each lap and the
official times pin it down: every lap is re-timed piecewise-linearly between the
start line, the two sector lines and the finish so that elapsed time at those
four points equals the official cumulative time. The size of the correction is
kept per lap as `retime_residual_s` and drives the quality verdict.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from . import align
from . import geometry as geo

GOOD_RESIDUAL_S = 0.15
OK_RESIDUAL_S = 0.30
SECTOR_SUM_TOLERANCE_S = 0.02
MAX_PATH_ERROR = 0.08  # gross disagreement between integrated speed and position travel


@dataclass
class AlignedSession:
    circuit: str
    reference: geo.ReferenceLine
    sector_lines: tuple[float, float] | None
    laps: pd.DataFrame
    samples: pd.DataFrame
    clock_lags: dict[str, float]


def _td(value) -> float:
    return value.total_seconds() if pd.notna(value) else float("nan")


def fit_sector_lines(
    session, tracks: dict[str, align.DriverTrack], windows: dict[str, list[align.LapWindow]], length: float
) -> tuple[float, float] | None:
    """Locate the two sector timing lines on the reference line.

    For the right s, telemetry elapsed time from the start line to s equals the
    official cumulative sector time on average, so the median discrepancy across
    all flying laps crosses zero there.
    """
    laps = session.laps
    rows = []
    for abbr, wins in windows.items():
        track = tracks[abbr]
        for w in wins:
            lap = laps[(laps["Driver"] == abbr) & (laps["LapNumber"] == w.lap)]
            if lap.empty:
                continue
            lap = lap.iloc[0]
            if not lap["IsAccurate"] or pd.notna(lap["PitInTime"]) or pd.notna(lap["PitOutTime"]):
                continue
            s1, s2, s3 = _td(lap["Sector1Time"]), _td(lap["Sector2Time"]), _td(lap["Sector3Time"])
            if not np.isfinite([s1, s2, s3]).all():
                continue
            rows.append((track, w, s1, s1 + s2))
    if len(rows) < 20:
        return None

    fitted = []
    for which, (lo, hi) in enumerate(((0.05, 0.6), (0.4, 0.95))):
        candidates = np.arange(lo * length, hi * length, 5.0)
        discrepancy = np.full((len(rows), len(candidates)), np.nan)
        for i, (track, w, cum1, cum2) in enumerate(rows):
            target = cum1 if which == 0 else cum2
            base = w.k_start * length
            a, b = np.searchsorted(track.t_pos, w.t_start - 1), np.searchsorted(track.t_pos, w.t_end + 1)
            s, t = track.s_pos[a:b], track.t_pos[a:b]
            if len(s) < 50:
                continue
            times = np.interp(base + candidates, s, t)
            discrepancy[i] = (times - w.t_start) - target
        median = np.nanmedian(discrepancy, axis=0)
        sign = np.sign(median)
        crossings = np.where(np.diff(sign) > 0)[0]
        if len(crossings) == 0:
            return None
        # Take the crossing with the smallest local slope noise: the one nearest to zero overall.
        k = int(crossings[np.argmin(np.abs(median[crossings]) + np.abs(median[crossings + 1]))])
        m0, m1 = median[k], median[k + 1]
        fitted.append(float(candidates[k] + (0 - m0) / (m1 - m0) * 5.0))
    return fitted[0], fitted[1]


def _retime_anchors(
    track: align.DriverTrack,
    w: align.LapWindow,
    lap: pd.Series,
    sector_lines: tuple[float, float] | None,
    length: float,
) -> tuple[np.ndarray, np.ndarray, str, float]:
    """(telemetry anchor times, official cumulative times, mode, residual)."""
    official = w.official
    s1, s2, s3 = _td(lap["Sector1Time"]), _td(lap["Sector2Time"]), _td(lap["Sector3Time"])
    have_sectors = (
        sector_lines is not None
        and np.isfinite([s1, s2, s3]).all()
        and np.isfinite(official)
        and abs(s1 + s2 + s3 - official) <= SECTOR_SUM_TOLERANCE_S
    )
    if have_sectors:
        base = w.k_start * length
        a, b = np.searchsorted(track.t_pos, w.t_start - 1), np.searchsorted(track.t_pos, w.t_end + 1)
        s, t = track.s_pos[a:b], track.t_pos[a:b]
        if len(s) >= 50:
            mid = np.interp(base + np.array(sector_lines), s, t)
            anchors = np.array([w.t_start, mid[0], mid[1], w.t_end])
            cumulative = np.array([0.0, s1, s1 + s2, official])
            if np.all(np.diff(anchors) > 0):
                residual = float(np.max(np.abs(np.diff(anchors) - np.diff(cumulative))))
                return anchors, cumulative, "sector", residual
    if np.isfinite(official):
        return (
            np.array([w.t_start, w.t_end]),
            np.array([0.0, official]),
            "lap",
            abs(w.error_s),
        )
    return np.array([w.t_start, w.t_end]), np.array([0.0, w.duration]), "none", float("nan")


def screen_signals(laps: pd.DataFrame, samples: pd.DataFrame) -> pd.DataFrame:
    """Keep timed laps even if the car feed is missing or frozen while positions still update."""
    result = laps.copy()
    result["timing_valid"] = result["comparable"]
    # Independent cross-check of the distance from the speed feed against position data.
    ok = result["path_error"].le(MAX_PATH_ERROR)
    if samples.empty:
        result["comparable"] = False
        return result
    keys = ["driver", "lap"]
    # Each stored lap is a contiguous block in sample time order.
    first = samples.driver.ne(samples.driver.shift()) | samples.lap.ne(samples.lap.shift())
    moving = samples.speed.ne(samples.speed.shift()) | samples.rpm.ne(samples.rpm.shift())
    # Include the gap to the next valid reading and either lap boundary.
    stamps = samples.t_lap
    start = stamps.where(first, 0)
    index = pd.MultiIndex.from_frame(result[keys])
    for mask in [moving, samples.throttle.between(0, 100)]:
        observed = stamps.where(mask, start.where(first))
        since = stamps - observed.ffill().shift()
        gap = since.where(~first, start)
        last = observed.ffill().groupby([samples.driver, samples.lap]).last()
        longest = gap.groupby([samples.driver, samples.lap]).max()
        ok &= longest.reindex(index).to_numpy() <= align.MAX_LAP_GAP_S
        ok &= result["tel_duration"] - last.reindex(index).to_numpy() <= align.MAX_LAP_GAP_S
    result["comparable"] &= ok
    return result


def align_session(
    session, reference: geo.ReferenceLine, circuit: str, *, keep_samples: bool = True
) -> AlignedSession:
    results = session.results.set_index("Abbreviation")
    tracks: dict[str, align.DriverTrack] = {}
    windows: dict[str, list[align.LapWindow]] = {}
    for abbr, row in results.iterrows():
        track = align.build_driver_track(session, str(row["DriverNumber"]), abbr, reference)
        if track is None:
            continue
        tracks[abbr] = track
        windows[abbr] = align.lap_windows(session, track, reference)

    length = reference.length
    sector_lines = fit_sector_lines(session, tracks, windows, length)

    lap_rows: list[dict] = []
    sample_frames: list[pd.DataFrame] = []
    laps = session.laps
    for abbr, wins in windows.items():
        track = tracks[abbr]
        speed = track.car["Speed"].to_numpy(dtype=float)
        throttle = track.car["Throttle"].to_numpy(dtype=float)
        brake = track.car["Brake"].to_numpy()
        gear = track.car["nGear"].to_numpy()
        rpm = track.car["RPM"].to_numpy(dtype=float)
        for w in wins:
            sel = laps[(laps["Driver"] == abbr) & (laps["LapNumber"] == w.lap)]
            if sel.empty:
                continue
            lap = sel.iloc[0]
            standing = w.standing_start
            if standing:
                anchors, cumulative, mode, residual = (
                    np.array([w.t_start, w.t_end]),
                    np.array([0.0, w.duration]),
                    "none",
                    float("nan"),
                )
            else:
                anchors, cumulative, mode, residual = _retime_anchors(track, w, lap, sector_lines, length)

            if residual == residual:
                verdict = (
                    "good" if residual <= GOOD_RESIDUAL_S else "ok" if residual <= OK_RESIDUAL_S else "poor"
                )
            else:
                verdict = "unverified"
            pit_in, pit_out = pd.notna(lap["PitInTime"]), pd.notna(lap["PitOutTime"])
            deleted = bool(lap.get("Deleted")) if pd.notna(lap.get("Deleted")) else False
            track_status = str(lap["TrackStatus"]) if pd.notna(lap["TrackStatus"]) else ""
            gap_ok = w.max_gap_s <= align.MAX_LAP_GAP_S
            valid = bool(lap["IsAccurate"]) and not pit_in and not pit_out and not deleted and not standing
            # `clean` (green track, for pace statistics) is stricter than `comparable`
            # (a verified flying lap; a yellow in one sector does not stop a duel).
            clean = valid and track_status == "1"
            lap_rows.append(
                {
                    "driver": abbr,
                    "number": str(track.number),
                    "team": lap["Team"],
                    "lap": w.lap,
                    "stint": lap["Stint"],
                    "compound": lap["Compound"],
                    "tyre_life": lap["TyreLife"],
                    "fresh_tyre": lap["FreshTyre"],
                    "lap_time": w.official,
                    "sector1": _td(lap["Sector1Time"]),
                    "sector2": _td(lap["Sector2Time"]),
                    "sector3": _td(lap["Sector3Time"]),
                    "speed_i1": lap["SpeedI1"],
                    "speed_i2": lap["SpeedI2"],
                    "speed_fl": lap["SpeedFL"],
                    "speed_st": lap["SpeedST"],
                    "position": lap["Position"],
                    "track_status": track_status,
                    "is_accurate": bool(lap["IsAccurate"]),
                    "deleted": deleted,
                    "pit_in": bool(pit_in),
                    "pit_out": bool(pit_out),
                    "standing_start": standing,
                    "t_start": w.t_start,
                    "t_end": w.t_end,
                    "tel_duration": w.duration,
                    "raw_error_s": w.error_s,
                    "retime": mode,
                    "retime_residual_s": residual,
                    "path_error": w.path_error,
                    "max_gap_s": w.max_gap_s,
                    "quality": verdict,
                    "clean": clean,
                    "comparable": valid and verdict in ("good", "ok") and gap_ok,
                    "clock_lag_s": track.clock_lag_s,
                }
            )
            if not keep_samples or mode == "none" and not standing:
                continue
            c0, c1 = np.searchsorted(track.t_car, w.t_start), np.searchsorted(track.t_car, w.t_end)
            if c1 - c0 < 20:
                continue
            t = track.t_car[c0:c1]
            s_lap = track.s_unw[c0:c1] - w.k_start * length
            frame = pd.DataFrame(
                {
                    "driver": abbr,
                    "lap": w.lap,
                    # Raw elapsed time on the telemetry clock; official anchoring happens per
                    # request in profiles.make_profile so the stored data stays honest.
                    "t_lap": t - w.t_start,
                    "s": s_lap,
                    "speed": speed[c0:c1],
                    "throttle": throttle[c0:c1],
                    "brake": brake[c0:c1],
                    "gear": gear[c0:c1],
                    "rpm": rpm[c0:c1],
                    "x": track.xy[c0:c1, 0],
                    "y": track.xy[c0:c1, 1],
                    "lateral": track.lateral[c0:c1],
                }
            )
            sample_frames.append(frame.dropna(subset=["s"]))

    lap_table = pd.DataFrame(lap_rows)
    samples = pd.concat(sample_frames, ignore_index=True) if sample_frames else pd.DataFrame()
    if keep_samples and not lap_table.empty:
        lap_table = screen_signals(lap_table, samples)
    return AlignedSession(
        circuit=circuit,
        reference=reference,
        sector_lines=sector_lines,
        laps=lap_table,
        samples=samples,
        clock_lags={a: t.clock_lag_s for a, t in tracks.items()},
    )


def quality_report(aligned: AlignedSession) -> dict:
    laps = aligned.laps
    flying = laps[laps["clean"]]
    best = (
        laps[laps["comparable"] & laps["lap_time"].notna()].sort_values("lap_time").groupby("driver").head(1)
    )

    def share(frame: pd.DataFrame, verdicts: tuple[str, ...]) -> float:
        return float(frame["quality"].isin(verdicts).mean()) if len(frame) else float("nan")

    return {
        "circuit": aligned.circuit,
        "reference_length_m": round(aligned.reference.length, 1),
        "sector_lines_m": None
        if aligned.sector_lines is None
        else [round(v, 1) for v in aligned.sector_lines],
        "laps_total": int(len(laps)),
        "laps_clean": int(len(flying)),
        "clean_good_share": share(flying, ("good",)),
        "clean_good_or_ok_share": share(flying, ("good", "ok")),
        "best_laps": int(len(best)),
        "best_laps_good_or_ok_share": share(best, ("good", "ok")),
        "best_laps_comparable_share": float(best["comparable"].mean()) if len(best) else float("nan"),
        "median_abs_residual_s": float(flying["retime_residual_s"].abs().median())
        if len(flying)
        else float("nan"),
        "p90_abs_residual_s": float(flying["retime_residual_s"].abs().quantile(0.9))
        if len(flying)
        else float("nan"),
        "median_path_error": float(flying["path_error"].median()) if len(flying) else float("nan"),
        "clock_lag_s_median": float(np.median(list(aligned.clock_lags.values())))
        if aligned.clock_lags
        else float("nan"),
        "drivers_with_position": len(aligned.clock_lags),
    }
