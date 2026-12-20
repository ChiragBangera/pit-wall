"""Write and read the per-session derived artifacts (Parquet tables + JSON meta)."""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.spatial import cKDTree

from f1engine import PIPELINE_VERSION, config, fileio

from . import geometry as geo
from . import noise as noise_mod
from . import race as race_mod
from .laps import AlignedSession, quality_report, screen_signals

SESSION_NAMES = {
    "FP1": "Practice 1",
    "FP2": "Practice 2",
    "FP3": "Practice 3",
    "SQ": "Sprint Qualifying",
    "S": "Sprint",
    "Q": "Qualifying",
    "R": "Race",
}


def session_dir(year: int, round_number: int, code: str) -> Path:
    return config.DERIVED_DIR / str(year) / f"R{round_number:02d}" / code


def same_reference_frame(a: dict, b: dict) -> bool:
    """True when two sessions were aligned to the same reference line: same lap length, same start point.

    Distances from different reference lines cannot be compared, even at the same circuit: the start
    of the lap, or the whole length, moves whenever the line is rebuilt.
    """
    ca, cb = a["circuit"], b["circuit"]
    return abs(ca["length"] - cb["length"]) < 1.0 and bool(
        np.allclose(ca["outline"][0], cb["outline"][0], atol=2.0)
    )


def _seconds(value) -> float | None:
    if value is None or pd.isna(value):
        return None
    return float(value.total_seconds()) if hasattr(value, "total_seconds") else float(value)


def _clean(value):
    if value is None:
        return None
    if isinstance(value, float) and not np.isfinite(value):
        return None
    if isinstance(value, np.generic):
        return _clean(value.item())
    if pd.isna(value) if not isinstance(value, (list, dict, str)) else False:
        return None
    return value


def locate_corners(ref: geo.ReferenceLine, corners: pd.DataFrame) -> list[dict]:
    """Place each numbered corner on the reference line, in driving order."""
    tree = cKDTree(ref.xy)
    out: list[dict] = []
    previous = -1.0
    for _, row in corners.iterrows():
        point = np.array([row["X"], row["Y"]]) / 10.0
        candidates = tree.query_ball_point(point, r=60.0)
        if not candidates:
            continue
        idx = np.array(sorted(candidates))
        dist = np.hypot(*(ref.xy[idx] - point).T)
        # Split into contiguous clusters along the line and take each cluster's closest vertex.
        breaks = np.where(np.diff(idx) > 100)[0] + 1
        options = []
        for group in np.split(np.arange(len(idx)), breaks):
            best = group[np.argmin(dist[group])]
            options.append((float(idx[best] * ref.spacing), float(dist[best])))
        ahead = [o for o in options if o[0] > previous]
        s, d = min(ahead or options, key=lambda o: o[1])
        previous = s
        out.append(
            {
                "number": int(row["Number"]),
                "letter": str(row["Letter"] or ""),
                "s": round(s, 1),
                "x": round(float(point[0]), 1),
                "y": round(float(point[1]), 1),
                "angle": round(float(row["Angle"]), 1),
                "offset_m": round(d, 1),
            }
        )
    return out


def build_meta(session, aligned: AlignedSession, year: int, round_number: int, code: str) -> dict:
    results = session.results
    drivers = []
    for _, r in results.iterrows():
        drivers.append(
            {
                "abbr": r["Abbreviation"],
                "number": str(r["DriverNumber"]),
                "name": r["FullName"],
                "team": r["TeamName"],
                "color": f"#{r['TeamColor']}" if isinstance(r["TeamColor"], str) and r["TeamColor"] else None,
                "position": _clean(r["Position"]),
                "classified": _clean(r.get("ClassifiedPosition")),
                "grid": _clean(r.get("GridPosition")),
                "status": _clean(r.get("Status")),
                "points": _clean(r.get("Points")),
                "q1": _seconds(r.get("Q1")),
                "q2": _seconds(r.get("Q2")),
                "q3": _seconds(r.get("Q3")),
                "time": _seconds(r.get("Time")),
            }
        )

    circuit = {}
    try:
        info = session.get_circuit_info()
        circuit["corners"] = locate_corners(aligned.reference, info.corners)
        circuit["rotation"] = float(info.rotation)
    except Exception:  # circuit metadata is optional; laps and telemetry do not depend on it
        circuit["corners"] = []
        circuit["rotation"] = 0.0
    step = int(10.0 / aligned.reference.spacing)
    outline = aligned.reference.xy[::step]
    circuit.update(
        {
            "key": aligned.circuit,
            "length": round(aligned.reference.length, 1),
            "sector_lines": None
            if aligned.sector_lines is None
            else [round(v, 1) for v in aligned.sector_lines],
            "outline": np.round(outline, 1).tolist(),
        }
    )

    weather = []
    if session.weather_data is not None and len(session.weather_data):
        w = session.weather_data
        for _, r in w.iterrows():
            weather.append(
                {
                    "t": _seconds(r["Time"]),
                    "air": _clean(float(r["AirTemp"])),
                    "track": _clean(float(r["TrackTemp"])),
                    "humidity": _clean(float(r["Humidity"])),
                    "wind": _clean(float(r["WindSpeed"])),
                    "wind_dir": _clean(float(r["WindDirection"])),
                    "rain": bool(r["Rainfall"]),
                }
            )

    track_status = [
        {"t": _seconds(r["Time"]), "status": str(r["Status"]), "message": str(r["Message"])}
        for _, r in session.track_status.iterrows()
    ]

    t0 = session.t0_date
    messages = []
    for _, r in session.race_control_messages.iterrows():
        time = r["Time"]
        messages.append(
            {
                "t": float((time - t0).total_seconds()) if pd.notna(time) else None,
                "category": _clean(r.get("Category")),
                "message": _clean(r.get("Message")),
                "flag": _clean(r.get("Flag")),
                "scope": _clean(r.get("Scope")),
                "sector": _clean(r.get("Sector")),
                "driver": _clean(r.get("RacingNumber")),
                "lap": _clean(r.get("Lap")),
            }
        )

    sector_lines = circuit["sector_lines"]
    noise = noise_mod.measure_noise_floor(aligned.laps, aligned.samples, circuit["length"], sector_lines)

    event = session.event
    return {
        "pipeline_version": PIPELINE_VERSION,
        "source": getattr(session, "source", "FastF1"),
        "timing_only": not aligned.laps["comparable"].any(),
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "year": year,
        "round": round_number,
        "code": code,
        "name": SESSION_NAMES.get(code, session.name),
        "event": {
            "name": event["EventName"],
            "official_name": event["OfficialEventName"],
            "location": event["Location"],
            "country": event["Country"],
        },
        "date": session.date.isoformat() if session.date is not None else None,
        "total_laps": _clean(getattr(session, "total_laps", None)),
        "drivers": drivers,
        "circuit": circuit,
        "weather": weather,
        "track_status": track_status,
        "race_control": messages,
        "quality": {**quality_report(aligned), "timing_laps": int(len(session.laps))},
        "noise": noise,
        # Differences smaller than this over a 100 m stretch cannot be told from timestamp jitter.
        "noise_floor_s": round(max(noise.get("measurement_p90_s") or 0.03, 0.02), 3),
    }


def write_session(
    session, aligned: AlignedSession, year: int, round_number: int, code: str
) -> tuple[Path, bool]:
    """Write a session's artifacts. Returns the folder and whether race analytics (race.json) were written."""
    directory = session_dir(year, round_number, code)
    if aligned.samples.empty or aligned.laps.empty:
        raise ValueError("No aligned telemetry was published")
    fileio.write_parquet(directory / "laps.parquet", aligned.laps)
    samples = aligned.samples.astype(
        {
            "lap": "int16",
            "t_lap": "float32",
            "s": "float32",
            "speed": "float32",
            "throttle": "float32",
            "gear": "int8",
            "rpm": "float32",
            "x": "float32",
            "y": "float32",
            "lateral": "float32",
        }
    )
    fileio.write_parquet(directory / "samples.parquet", samples)
    meta = build_meta(session, aligned, year, round_number, code)
    # meta.json is written last of the required files: a session only counts as prepared once it exists.
    fileio.write_json(directory / "meta.json", meta)
    try:
        race = race_mod.build_race(session, meta)
        fileio.write_json(directory / "race.json", race)
    except Exception:  # race analytics are additive; never lose the telemetry artifacts over them
        logging.getLogger(__name__).exception("race analytics failed for %s R%s %s", year, round_number, code)
        return directory, False
    return directory, True


def _stamp(path: Path) -> int:
    """File modification time, used as a cache key so a fresh sync is picked up without a restart."""
    try:
        return path.stat().st_mtime_ns
    except FileNotFoundError:
        return 0


@lru_cache(maxsize=64)
def _load_meta(path: Path, stamp: int) -> dict | None:
    return json.loads(path.read_text()) if stamp else None


def read_meta(year: int, round_number: int, code: str) -> dict | None:
    path = session_dir(year, round_number, code) / "meta.json"
    return _load_meta(path, _stamp(path))


@lru_cache(maxsize=64)
def _load_table(path: Path, stamp: int) -> pd.DataFrame | None:
    return pd.read_parquet(path) if stamp else None


@lru_cache(maxsize=64)
def _screen_cached(path: Path, stamp: int, sample_stamp: int) -> pd.DataFrame | None:
    table = _load_table(path, stamp)
    # Earlier archives verified the lap clock but did not check for frozen car signals.
    if table is None or "timing_valid" in table or not sample_stamp:
        return table
    signals = pd.read_parquet(
        path.with_name("samples.parquet"), columns=["driver", "lap", "t_lap", "speed", "rpm", "throttle"]
    )
    return screen_signals(table, signals)


def read_laps(year: int, round_number: int, code: str) -> pd.DataFrame | None:
    path = session_dir(year, round_number, code) / "laps.parquet"
    return _screen_cached(path, _stamp(path), _stamp(path.with_name("samples.parquet")))


@lru_cache(maxsize=8)
def _load_samples(path: Path, stamp: int) -> pd.DataFrame | None:
    if not stamp:
        return None
    return pd.read_parquet(path).set_index(["driver", "lap"]).sort_index()


def read_samples(year: int, round_number: int, code: str) -> pd.DataFrame | None:
    path = session_dir(year, round_number, code) / "samples.parquet"
    return _load_samples(path, _stamp(path))


@lru_cache(maxsize=32)
def _load_indexed(path: Path, stamp: int) -> pd.DataFrame | None:
    if not stamp:
        return None
    return pd.read_parquet(path).set_index(["driver", "lap"]).sort_index()


def read_corners(year: int, round_number: int, code: str) -> pd.DataFrame | None:
    path = session_dir(year, round_number, code) / "corners.parquet"
    return _load_indexed(path, _stamp(path))


def read_lapstats(year: int, round_number: int, code: str) -> pd.DataFrame | None:
    path = session_dir(year, round_number, code) / "lapstats.parquet"
    return _load_table(path, _stamp(path))


@lru_cache(maxsize=32)
def _load_json(path: Path, stamp: int) -> dict | None:
    return json.loads(path.read_text()) if stamp else None


def read_race(year: int, round_number: int, code: str) -> dict | None:
    path = session_dir(year, round_number, code) / "race.json"
    return _load_json(path, _stamp(path))


def available_sessions(year: int) -> dict[int, list[str]]:
    root = config.DERIVED_DIR / str(year)
    found: dict[int, list[str]] = {}
    if not root.exists():
        return found
    for round_dir in sorted(root.glob("R*")):
        codes = [p.name for p in round_dir.iterdir() if (p / "meta.json").exists()]
        if codes:
            found[int(round_dir.name[1:])] = sorted(
                codes, key=lambda c: list(SESSION_NAMES).index(c) if c in SESSION_NAMES else 99
            )
    return found
