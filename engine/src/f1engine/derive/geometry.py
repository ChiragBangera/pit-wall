"""Circuit reference line and monotone projection of positions onto it.

The reference line is built once per circuit from pooled fast laps, so every lap
of every session at that circuit shares one distance axis (s = 0 at the
start/finish line). Positions are projected with a forward-windowed nearest
search, which keeps the estimate on the correct road where the track passes
close to itself (for example Baku's main straight and the T5/T6 approach).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.interpolate import splev, splprep
from scipy.spatial import cKDTree

SPACING_M = 0.5
POSITION_NOISE_M = 2.0
MAX_SPEED_MS = 120.0  # ~430 km/h, generous upper bound for window sizing


@dataclass
class ReferenceLine:
    xy: np.ndarray  # (N, 2) metres, closed loop without repeated end point
    length: float  # metres
    spacing: float = SPACING_M

    @property
    def n(self) -> int:
        return len(self.xy)

    def s_of_index(self, index: np.ndarray | int) -> np.ndarray | float:
        return np.asarray(index) * self.spacing

    def to_json(self) -> dict:
        return {"spacing": self.spacing, "length": self.length, "xy": np.round(self.xy, 2).tolist()}

    @classmethod
    def from_json(cls, data: dict) -> ReferenceLine:
        return cls(
            xy=np.asarray(data["xy"], dtype=float),
            length=float(data["length"]),
            spacing=float(data["spacing"]),
        )


def _chord_param(points: np.ndarray) -> np.ndarray:
    seg = np.hypot(*np.diff(points, axis=0).T)
    return np.concatenate([[0.0], np.cumsum(seg)])


def _resample_periodic(points: np.ndarray, smoothing_m: float) -> np.ndarray:
    """Fit a periodic smoothing spline through an (almost) closed polyline and
    resample it at uniform arc length."""
    pts = points.copy()
    if np.hypot(*(pts[0] - pts[-1])) > 1e-6:
        pts = np.vstack([pts, pts[0]])
    u = _chord_param(pts)
    u = u / u[-1]
    # Drop duplicate parameters (stationary samples) which splprep rejects.
    keep = np.concatenate([[True], np.diff(u) > 1e-9])
    pts, u = pts[keep], u[keep]
    smoothing = len(pts) * smoothing_m**2
    tck, _ = splprep([pts[:, 0], pts[:, 1]], u=u, s=smoothing, per=True)
    dense_u = np.linspace(0.0, 1.0, 20000)
    x, y = splev(dense_u, tck)
    dense = np.column_stack([x, y])
    arc = _chord_param(dense)
    total = arc[-1]
    count = int(round(total / SPACING_M))
    targets = np.linspace(0.0, total, count, endpoint=False)
    xs = np.interp(targets, arc, dense[:, 0])
    ys = np.interp(targets, arc, dense[:, 1])
    return np.column_stack([xs, ys])


def build_initial_line(lap_xy: np.ndarray) -> ReferenceLine:
    """Reference line from one lap's (x, y) samples in metres."""
    xy = _resample_periodic(lap_xy, POSITION_NOISE_M)
    length = float(np.hypot(*np.diff(np.vstack([xy, xy[:1]]), axis=0).T).sum())
    return ReferenceLine(xy=xy, length=length)


def project_monotone(
    ref: ReferenceLine,
    t: np.ndarray,
    xy: np.ndarray,
    seed_index: int | None = None,
    max_lateral_m: float = 80.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Project a time-ordered position track onto the reference line.

    Returns (s_unwrapped, lateral): distance travelled along the line in metres
    (continuous across start/finish, so it increases by ~L each lap) and the
    distance from the line. Samples that cannot be placed get NaN.
    """
    n = len(t)
    s_out = np.full(n, np.nan)
    lat_out = np.full(n, np.nan)
    if n == 0:
        return s_out, lat_out

    tree = cKDTree(ref.xy)
    nv = ref.n
    sp = ref.spacing
    back = int(30.0 / sp)

    if seed_index is None:
        dist, idx = tree.query(xy[0])
        seed_index = int(idx)
    index = seed_index
    unwrapped_index = float(index)
    prev_t = t[0]

    for i in range(n):
        dt = max(t[i] - prev_t, 0.0) if i else 0.0
        fwd = int((MAX_SPEED_MS * dt + 40.0) / sp)
        fwd = min(fwd, nv // 2 - back - 1)
        window = (index + np.arange(-back, fwd + 1)) % nv
        d2 = ((ref.xy[window] - xy[i]) ** 2).sum(axis=1)
        j = int(np.argmin(d2))
        lateral = float(np.sqrt(d2[j]))
        if lateral > max_lateral_m:
            # Lost: reseed from the global nearest vertex, but only accept it if it is plausibly
            # ahead of where we were (never jump backwards). `prev_t` stays at the last placed
            # sample, so the longer the car has been lost the further ahead it may have got.
            dist, idx = tree.query(xy[i])
            if dist <= max_lateral_m:
                delta = (int(idx) - index) % nv
                if delta > nv // 2:
                    delta -= nv
                if -back <= delta <= max(fwd, int(300.0 / sp)):
                    index = int(idx)
                    unwrapped_index += delta
                    s_out[i] = unwrapped_index * sp
                    lat_out[i] = float(dist)
                    prev_t = t[i]
            continue
        step = int(window[j] - index) % nv
        if step > nv // 2:
            step -= nv
        index = int(window[j])
        unwrapped_index += step
        s_out[i] = unwrapped_index * sp
        lat_out[i] = lateral
        prev_t = t[i]
    return s_out, lat_out


def refine_line(
    initial: ReferenceLine,
    tracks: list[tuple[np.ndarray, np.ndarray]],
    bin_m: float = 3.0,
) -> ReferenceLine:
    """Re-estimate the centre-line as the per-bin median of pooled laps.

    tracks: list of (t, xy) for single laps, each starting near s = 0.
    """
    pooled_s: list[np.ndarray] = []
    pooled_xy: list[np.ndarray] = []
    for t, xy in tracks:
        s, lat = project_monotone(initial, t, xy, seed_index=None)
        ok = np.isfinite(s)
        pooled_s.append(np.mod(s[ok], initial.length))
        pooled_xy.append(xy[ok])
    s_all = np.concatenate(pooled_s)
    xy_all = np.vstack(pooled_xy)
    nbins = int(initial.length // bin_m)
    bins = np.minimum((s_all / bin_m).astype(int), nbins - 1)
    med = np.full((nbins, 2), np.nan)
    for b in range(nbins):
        pick = bins == b
        if pick.sum() >= 3:
            med[b] = np.median(xy_all[pick], axis=0)
    good = np.isfinite(med[:, 0])
    if good.sum() < nbins * 0.9:
        return initial
    idx = np.arange(nbins)
    med[:, 0] = np.interp(idx, idx[good], med[good, 0], period=nbins)
    med[:, 1] = np.interp(idx, idx[good], med[good, 1], period=nbins)
    xy = _resample_periodic(med, 1.0)
    length = float(np.hypot(*np.diff(np.vstack([xy, xy[:1]]), axis=0).T).sum())
    return ReferenceLine(xy=xy, length=length)


def rotate_origin(ref: ReferenceLine, origin_xy: np.ndarray) -> ReferenceLine:
    """Shift the loop so that index 0 is the vertex nearest to origin_xy."""
    d2 = ((ref.xy - origin_xy) ** 2).sum(axis=1)
    k = int(np.argmin(d2))
    return ReferenceLine(xy=np.roll(ref.xy, -k, axis=0), length=ref.length, spacing=ref.spacing)


def fold_ratio(ref: ReferenceLine, window_m: float = 40.0) -> float:
    """Smallest chord/arc ratio over all windows of the loop.

    A healthy racing line never doubles back, so over 40 m the straight-line distance stays above
    about a third of the arc length even through a hairpin. A fold (like the one a padded closing
    segment used to create at the start/finish line) drives it towards zero.
    """
    step = int(window_m / ref.spacing)
    ahead = np.roll(ref.xy, -step, axis=0)
    chord = np.hypot(*(ahead - ref.xy).T)
    return float(chord.min() / (step * ref.spacing))


def circular_median(values: np.ndarray, period: float) -> float:
    """Median of angles on a circle of the given period (for s near the start line)."""
    if len(values) == 0:
        return float("nan")
    angles = values / period * 2 * np.pi
    mean_angle = np.arctan2(np.sin(angles).mean(), np.cos(angles).mean())
    centre = (mean_angle / (2 * np.pi) * period) % period
    wrapped = ((values - centre + period / 2) % period) - period / 2
    return float((centre + np.median(wrapped)) % period)
