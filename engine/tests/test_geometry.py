"""Projection must recover known distances, including on a track that crosses itself."""

import numpy as np

from f1engine.derive import geometry as geo


def stadium(length_straight=800.0, radius=150.0, n=400):
    """A closed stadium-shaped loop, sampled uniformly by angle/length (metres)."""
    top = np.column_stack([np.linspace(0, length_straight, n), np.full(n, radius)])
    right = np.column_stack(
        [
            length_straight + radius * np.sin(np.linspace(0, np.pi, n)),
            radius * np.cos(np.linspace(0, np.pi, n)),
        ]
    )
    bottom = np.column_stack([np.linspace(length_straight, 0, n), np.full(n, -radius)])
    left = np.column_stack(
        [-radius * np.sin(np.linspace(0, np.pi, n)), -radius * np.cos(np.linspace(0, np.pi, n))]
    )
    return np.vstack([top, right, bottom, left])


def figure_eight(n=1200):
    a = 300.0
    u = np.linspace(0, 2 * np.pi, n, endpoint=False)
    return np.column_stack([a * np.sin(u), a * np.sin(u) * np.cos(u)])


def drive(line_xy, laps, speed):
    """Positions of a car travelling `laps` laps of a closed polyline at constant speed, 4 Hz."""
    closed = np.vstack([line_xy, line_xy[:1]])
    seg = np.hypot(*np.diff(closed, axis=0).T)
    cum = np.concatenate([[0], np.cumsum(seg)])
    total = cum[-1]
    t = np.arange(0, laps * total / speed, 0.25)
    dist = (t * speed) % total
    x = np.interp(dist, cum, closed[:, 0])
    y = np.interp(dist, cum, closed[:, 1])
    return t, np.column_stack([x, y]), total


def test_reference_line_length_matches_loop():
    lap = stadium()
    ref = geo.build_initial_line(lap)
    expected = 2 * 800 + 2 * np.pi * 150
    assert abs(ref.length - expected) < 6.0


def test_projection_recovers_distance_over_several_laps():
    lap = stadium()
    ref = geo.build_initial_line(lap)
    t, xy, _ = drive(lap, laps=3, speed=60.0)
    s, lateral = geo.project_monotone(ref, t, xy)
    truth = t * 60.0
    offset = np.median(s - truth)
    assert np.nanmax(np.abs(s - truth - offset)) < 4.0
    assert np.nanmax(lateral) < 6.0  # initial line is smoothed, so corners are cut slightly
    assert np.all(np.diff(s) >= -1e-6)


def test_projection_is_not_fooled_by_a_crossover():
    lap = figure_eight()
    ref = geo.build_initial_line(lap)
    t, xy, total = drive(lap, laps=2, speed=50.0)
    s, _ = geo.project_monotone(ref, t, xy, seed_index=0)
    truth = t * 50.0
    # After two laps the unwrapped distance must have advanced two full laps, not jumped branches.
    assert abs((s[-1] - s[0]) - (truth[-1] - truth[0])) < 15.0
    assert np.nanmax(np.abs(np.diff(s))) < 50.0 * 0.25 + 10.0


def test_projection_resumes_after_a_long_stretch_off_the_line():
    """Samples lost for a long time must not leave the search window stuck at the last good place."""
    lap = stadium()
    ref = geo.build_initial_line(lap)
    t, xy, _ = drive(lap, laps=2, speed=60.0)
    lost = (t >= 20.0) & (t < 35.0)  # 15 s, about 900 m of driving, all of it far from the line
    away = xy.copy()
    away[lost] += 500.0
    s, _ = geo.project_monotone(ref, t, away, seed_index=0)
    after = t >= 35.0
    assert np.isfinite(s[after]).all()
    truth = t * 60.0
    offset = np.nanmedian(s[~lost] - truth[~lost])
    assert np.nanmax(np.abs(s[after] - truth[after] - offset)) < 6.0


def test_circular_median_handles_the_wrap():
    values = np.array([4995.0, 5000.0, 5004.0, 3.0, 8.0])  # straddles the start line of a 5000 m lap
    median = geo.circular_median(values, 5000.0)
    assert min(median, 5000.0 - median) < 6.0


def test_reference_built_from_padded_laps_does_not_fold_at_the_line():
    """A lap outline padded past the line used to overlap the straight and fold the loop."""
    lap = stadium()
    closed = np.vstack([lap, lap[:1]])
    seg = np.hypot(*np.diff(closed, axis=0).T)
    total = seg.sum()
    cum = np.concatenate([[0], np.cumsum(seg)])
    speed = 60.0
    rng = np.random.default_rng(3)

    def lap_track(pad_m):
        t = np.arange(-pad_m / speed, (total + pad_m) / speed, 0.25)
        dist = (t * speed) % total
        x = np.interp(dist, cum, closed[:, 0]) + rng.normal(0, 0.8, len(t))
        y = np.interp(dist, cum, closed[:, 1]) + rng.normal(0, 0.8, len(t))
        return t, np.column_stack([x, y])

    t_exact, xy_exact = lap_track(0.0)  # line to line, exactly
    line = geo.build_initial_line(xy_exact)
    line = geo.refine_line(line, [lap_track(40.0) for _ in range(6)])

    assert abs(line.length - total) / total < 0.006
    assert geo.fold_ratio(line) > 0.3

    # Along consecutive samples, distance along the line matches distance actually travelled,
    # including across the start/finish line.
    t, xy = lap_track(40.0)
    s, _ = geo.project_monotone(line, t, xy)
    step_s = np.diff(s)
    step_xy = np.hypot(*np.diff(xy, axis=0).T)
    assert np.nanmax(np.abs(step_s - step_xy)) < 6.0


def test_fold_ratio_flags_a_line_that_doubles_back():
    lap = stadium()
    # Start 60 m before the line and end 60 m after: closing the loop retraces 120 m of straight.
    folded = np.vstack([lap[-60:], lap, lap[:60]])
    ref = geo.build_initial_line(folded)
    assert geo.fold_ratio(ref) < 0.2
