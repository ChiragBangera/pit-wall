"""Compare laps on the shared distance grid: time delta and time gained per stretch."""

from __future__ import annotations

import numpy as np

from .profiles import LapProfile

SEGMENT_LENGTH_M = 100.0


def delta_time(reference: LapProfile, other: LapProfile) -> np.ndarray:
    """Seconds `other` is behind `reference` at each grid distance (negative = ahead)."""
    return other.t - reference.t


def segment_gains(reference: LapProfile, other: LapProfile, length: float) -> dict:
    """Time gained or lost by `other` against `reference` over fixed-length stretches.

    Positive values mean `other` lost time in the stretch. Stretch edges are equal
    in distance, so they are identical for any pair of laps at the circuit.
    """
    count = max(int(round(length / SEGMENT_LENGTH_M)), 1)
    edges = np.linspace(0.0, length, count + 1)
    d = delta_time(reference, other)
    at_edges = np.interp(edges, reference.s, d)
    return {"edges": edges, "loss": np.diff(at_edges)}
