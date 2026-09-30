"""Build (or load) the per-circuit reference line shared by every session there."""

from __future__ import annotations

import json
import re

import numpy as np

from f1engine import config

from . import geometry as geo
from .align import clean_positions

# Bump when the construction changes so stored lines are rebuilt. v2: no longer padded past the
# start/finish line (v1 folded back on itself there, inflating the line by ~37 m at Baku).
REFERENCE_VERSION = 2


def circuit_key(session) -> str:
    location = str(session.event["Location"])
    slug = re.sub(r"[^a-z0-9]+", "-", location.lower()).strip("-")
    return f"{session.event.year}-{slug}"


def reference_path(key: str):
    return config.DERIVED_DIR / "circuits" / f"{key}.json"


def load_reference(key: str) -> geo.ReferenceLine | None:
    path = reference_path(key)
    if not path.exists():
        return None
    data = json.loads(path.read_text())
    if data.get("version") != REFERENCE_VERSION:
        return None
    return geo.ReferenceLine.from_json(data)


def _lap_track(session, driver_number: str, t0: float, t1: float, pad: float = 0.4):
    t, xy = clean_positions(session.pos_data[driver_number])
    lo, hi = np.searchsorted(t, t0 - pad), np.searchsorted(t, t1 + pad)
    return t[lo:hi], xy[lo:hi]


def build_reference(session, pool: int = 10) -> geo.ReferenceLine:
    """Pool each top driver's fastest lap into one median racing line."""
    laps = session.laps
    usable = laps[laps["IsAccurate"].fillna(False) & laps["LapTime"].notna() & laps["LapStartTime"].notna()]
    usable = usable[usable["DriverNumber"].isin(session.pos_data.keys())]
    best = usable.sort_values("LapTime").groupby("DriverNumber", sort=False).head(1).head(pool)
    if len(best) < 3:
        raise RuntimeError("Not enough clean laps with position data to build a reference line")

    tracks = []
    starts_end_xy = []
    lap_outline = None
    for _, lap in best.iterrows():
        t0, t1 = lap["LapStartTime"].total_seconds(), lap["Time"].total_seconds()
        t, xy = _lap_track(session, lap["DriverNumber"], t0, t1)
        if len(t) <= 100:
            continue
        tracks.append((t, xy))  # padded a little either side so projection has context at the line
        edges = np.array([[np.interp(edge, t, xy[:, 0]), np.interp(edge, t, xy[:, 1])] for edge in (t0, t1)])
        starts_end_xy.extend(edges.tolist())
        if lap_outline is None:
            # The closed outline must run exactly from one line crossing to the next. Padding
            # it would overlap the start/finish straight and fold the loop onto itself.
            inside = (t > t0) & (t < t1)
            lap_outline = np.vstack([edges[0], xy[inside], edges[1]])

    line = geo.build_initial_line(lap_outline)
    for _ in range(2):
        line = geo.refine_line(line, tracks)
    origin = np.median(np.array(starts_end_xy), axis=0)
    line = geo.rotate_origin(line, origin)
    ratio = geo.fold_ratio(line)
    if ratio < 0.2:
        raise RuntimeError(f"Reference line folds back on itself (chord/arc {ratio:.2f}); refusing to use it")
    return line


def get_reference(session, *, rebuild: bool = False) -> tuple[str, geo.ReferenceLine]:
    key = circuit_key(session)
    if not rebuild:
        existing = load_reference(key)
        if existing is not None:
            return key, existing
    line = build_reference(session)
    path = reference_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({**line.to_json(), "version": REFERENCE_VERSION}))
    return key, line
