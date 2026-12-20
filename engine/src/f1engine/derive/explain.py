"""Turn per-window metrics of two laps into measured differences and plain sentences.

Every threshold is the resolution of the measurement (see corner_metrics.py), so a difference
only appears when it is larger than what the data can distinguish from noise. The sentences
describe *what differed on these two laps*; they only appear when the laps are like-for-like,
because in 2026 energy deployment, tyre state and traffic change a trace as much as driver skill.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import pandas as pd

BRAKE_POINT_TIE_FAST_M = 15.0  # braking from above 200 km/h: a single lap is good to about 11-22 m
BRAKE_POINT_TIE_SLOW_M = 8.0
MIN_SPEED_TIE_KPH = 3.0
THROTTLE_TIE_M = 15.0  # about one sample at 100 km/h
LIFT_TIE_S = 0.15
MAX_TYRE_AGE_GAP = 6


@dataclass
class Context:
    like_for_like: bool
    reasons: list[str]


def lap_context(a: dict, b: dict) -> Context:
    """Are two laps comparable enough for the narrative? `a`/`b` are lap-table records."""
    reasons: list[str] = []
    if not a.get("compound") or not b.get("compound"):
        reasons.append("tyre compound unavailable")
    elif a.get("compound") != b.get("compound"):
        reasons.append(f"different tyres ({_tyre(a)} and {_tyre(b)})")
    else:
        age_a, age_b = a.get("tyre_life"), b.get("tyre_life")
        if age_a is None or age_b is None:
            reasons.append("tyre age unavailable")
        elif abs(age_a - age_b) > MAX_TYRE_AGE_GAP:
            reasons.append(f"tyre age differs by {abs(age_a - age_b):.0f} laps")
    if a.get("track_status") != b.get("track_status"):
        reasons.append("track conditions (flags) differed")
    if a.get("session") != b.get("session"):
        reasons.append("laps are from different sessions")
    return Context(like_for_like=not reasons, reasons=reasons)


def _tyre(lap: dict) -> str:
    compound = (lap.get("compound") or "unknown").lower()
    age = lap.get("tyre_life")
    return f"{compound} {age:.0f} laps old" if age is not None and not math.isnan(age) else compound


def _num(row: pd.Series, name: str) -> float | None:
    value = row.get(name)
    return None if value is None or pd.isna(value) else float(value)


def _pair(gainer: pd.Series, loser: pd.Series, name: str) -> tuple[float, float] | None:
    won, lost = _num(gainer, name), _num(loser, name)
    return None if won is None or lost is None else (won, lost)


def corner_facts(gainer: pd.Series, loser: pd.Series) -> list[tuple[str, str]]:
    """Measured differences inside a corner window, each from the gainer's point of view.

    Only differences larger than the measurement's resolution are returned. Distances are
    "before the apex" (brake point) or "after the apex" (full throttle), so a smaller number
    means later braking / earlier throttle.
    """
    facts: list[tuple[str, str]] = []
    bp = _pair(gainer, loser, "brake_point_m")
    if bp:
        speeds = [v for v in (_num(gainer, "v_brake_on"), _num(loser, "v_brake_on")) if v is not None]
        tie = BRAKE_POINT_TIE_FAST_M if max(speeds, default=0.0) > 200 else BRAKE_POINT_TIE_SLOW_M
        apex = _pair(gainer, loser, "apex_s")
        gap = (
            bp[1] - bp[0] + (apex[0] - apex[1] if apex else 0)
        )  # positive: the gainer brakes later (closer to the apex)
        if abs(gap) >= tie:
            facts.append(("brake_point", f"brakes {abs(gap):.0f} m {'later' if gap > 0 else 'earlier'}"))
    vm = _pair(gainer, loser, "v_min")
    if vm and abs(vm[0] - vm[1]) >= MIN_SPEED_TIE_KPH:
        facts.append(
            ("v_min", f"{abs(vm[0] - vm[1]):.0f} km/h {'more' if vm[0] > vm[1] else 'less'} minimum speed")
        )
    fm = _pair(gainer, loser, "full_m")
    apex = _pair(gainer, loser, "apex_s")
    if fm and apex:
        fm = (fm[0] + apex[0], fm[1] + apex[1])
    if fm and abs(fm[0] - fm[1]) >= THROTTLE_TIE_M:
        facts.append(
            (
                "full_throttle",
                f"full throttle {abs(fm[0] - fm[1]):.0f} m {'sooner' if fm[0] < fm[1] else 'later'}",
            )
        )
    lift = _pair(gainer, loser, "lift_time")
    if lift and abs(lift[0] - lift[1]) >= LIFT_TIE_S:
        facts.append(
            (
                "lift",
                f"{abs(lift[0] - lift[1]):.2f} s {'less' if lift[0] < lift[1] else 'more'} off the throttle",
            )
        )
    return facts


def straight_facts(gainer: pd.Series, loser: pd.Series) -> list[tuple[str, str]]:
    facts: list[tuple[str, str]] = []
    vmax = _pair(gainer, loser, "v_max")
    if vmax and abs(vmax[0] - vmax[1]) >= MIN_SPEED_TIE_KPH:
        word = "faster" if vmax[0] > vmax[1] else "slower"
        facts.append(("top_speed", f"{abs(vmax[0] - vmax[1]):.0f} km/h {word} at the end of the straight"))
    fall = _pair(gainer, loser, "v_fall")
    if fall and abs(fall[0] - fall[1]) >= MIN_SPEED_TIE_KPH:
        word = "less" if fall[0] < fall[1] else "more"
        facts.append(("v_fall", f"{abs(fall[0] - fall[1]):.0f} km/h {word} speed lost before braking"))
    return facts


def compare_windows(
    windows: list[dict],
    table_a: pd.DataFrame,
    table_b: pd.DataFrame,
    names: tuple[str, str],
    noise_floor: float,
    context: Context,
) -> list[dict]:
    """One record per window: time difference (b minus a), measured differences and a sentence."""
    rows_a = table_a.set_index("window")
    rows_b = table_b.set_index("window")
    out = []
    for w in windows:
        i = w["index"]
        if i not in rows_a.index or i not in rows_b.index:
            continue
        a, b = rows_a.loc[i], rows_b.loc[i]
        ta, tb = _num(a, "time"), _num(b, "time")
        d_time = None if ta is None or tb is None else tb - ta
        record: dict = {"window": i, "name": w["name"], "kind": w["kind"], "delta_time": d_time, "facts": []}
        if d_time is None or abs(d_time) < noise_floor:
            record["significant"] = False
            out.append(record)
            continue
        record["significant"] = True
        # Everything below is from the point of view of whoever gained time in this window.
        (gainer_row, loser_row), (gainer, loser) = ((a, b), names) if d_time > 0 else ((b, a), names[::-1])
        facts = (
            corner_facts(gainer_row, loser_row)
            if w["kind"] == "corner"
            else straight_facts(gainer_row, loser_row)
        )
        if w["kind"] == "corner":
            record["entry_delta"] = (
                None
                if None in (_num(a, "entry_time"), _num(b, "entry_time"))
                else _num(b, "entry_time") - _num(a, "entry_time")
            )
            record["exit_delta"] = (
                None
                if None in (_num(a, "exit_time"), _num(b, "exit_time"))
                else _num(b, "exit_time") - _num(a, "exit_time")
            )
        record["facts"] = [{"kind": k, "text": t} for k, t in facts]
        record["gainer"], record["loser"] = gainer, loser
        gain = abs(d_time)
        if facts and context.like_for_like:
            record["sentence"] = (
                f"{gainer} gains {gain:.3f} s {_where(w)}: {', '.join(t for _, t in facts[:3])}."
            )
        elif facts:
            record["sentence"] = None  # measured differences are still listed; the narrative is withheld
        else:
            record["sentence"] = (
                f"{gainer} gains {gain:.3f} s {_where(w)}; no single measured difference explains it."
            )
        out.append(record)
    return out


def _where(w: dict) -> str:
    return f"through {w['name']}" if w["kind"] == "corner" else f"on the {w['name']}"


def type_breakdown(windows: list[dict], tables: list[pd.DataFrame]) -> dict:
    """Lap time split by stretch type, so a gap can be read as straights / slow / medium / fast corners."""
    labels = ["Straights", "Slow corners", "Medium corners", "Fast corners"]

    def bucket(w: dict) -> int:
        if w["kind"] == "straight":
            return 0
        return {"slow": 1, "medium": 2, "fast": 3}.get(w.get("speed_class") or "medium", 2)

    totals = []
    for table in tables:
        rows = table.set_index("window")
        sums = [0.0, 0.0, 0.0, 0.0]
        for w in windows:
            if w["index"] in rows.index:
                sums[bucket(w)] += float(rows.loc[w["index"], "time"])
        totals.append(sums)
    counts = [0, 0, 0, 0]
    for w in windows:
        counts[bucket(w)] += 1
    return {"labels": labels, "times": totals, "counts": counts}


def category_threshold(noise_floor: float, windows_in_category: int) -> float:
    """Smallest difference in a stretch type that is more than timing noise.

    Each window's time carries timing noise; separate windows add in quadrature, so the threshold for
    a type made of k windows grows with the square root of k.
    """
    return noise_floor * max(windows_in_category, 1) ** 0.5


def headline(
    names: tuple[str, str],
    times: list[list[float]],
    labels: list[str],
    noise_floor: float,
    counts: list[int] | None = None,
) -> str:
    """One sentence saying where the gap between two laps came from, by stretch type."""
    a, b = times[0], times[1]
    total = sum(b) - sum(a)
    faster, slower = (names[0], names[1]) if total > 0 else (names[1], names[0])
    parts = []
    level = []
    for i, (label, ta, tb) in enumerate(zip(labels, a, b, strict=True)):
        diff = (tb - ta) if total > 0 else (ta - tb)  # positive: `faster` gained here
        name = label.lower()
        limit = category_threshold(noise_floor, counts[i]) if counts else noise_floor
        if abs(diff) < limit:
            level.append(name)
        elif diff > 0:
            parts.append(
                (diff, f"{diff:.2f} s on the {name}" if name == "straights" else f"{diff:.2f} s in {name}")
            )
        else:
            parts.append((diff, f"gave back {abs(diff):.2f} s in {name}"))
    parts.sort(key=lambda p: -abs(p[0]))
    text = f"{faster} was {abs(total):.3f} s quicker than {slower}"
    if parts:
        text += ": " + ", ".join(p[1] for p in parts)
    if level:
        text += f"; {_join(level)} {'was' if len(level) == 1 else 'were'} level"
    return text + "."


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]
