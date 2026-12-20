"""Local JSON queries and archive scheduling. Network work runs in a child process."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Annotated, Literal

import numpy as np
import orjson
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi import Path as PathParam
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from f1engine import config, refresh
from f1engine.derive import artifacts, cars, duel, explain, track, turns
from f1engine.derive import round as round_mod
from f1engine.derive.profiles import lap_anchors, make_profile


class TelemetryResponse(Response):
    media_type = "application/json"

    def render(self, content) -> bytes:
        return orjson.dumps(content, option=orjson.OPT_SERIALIZE_NUMPY | orjson.OPT_NON_STR_KEYS)


app = FastAPI(title="Pit Wall engine", default_response_class=TelemetryResponse, lifespan=refresh.lifespan)
# The server has no login because it only listens on this machine. Refusing other Host headers keeps it
# that way when a web page tries DNS rebinding (its own hostname re-pointed at 127.0.0.1) to read the API.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])

Year = Annotated[int, PathParam(ge=2018, le=2100)]
Round = Annotated[int, PathParam(ge=1, le=40)]
SessionCodePath = Annotated[str, PathParam(pattern=r"^(FP1|FP2|FP3|SQ|S|Q|R)$")]

LAP_REF = re.compile(r"^(?P<code>[A-Z0-9]{1,3}):(?P<driver>[A-Z]{3}):(?P<lap>\d{1,3})$")


def _round(values: np.ndarray, digits: int) -> list:
    return np.round(values.astype(float), digits).tolist()


def _nullable(frame: pd.DataFrame) -> dict[str, list]:
    return {col: frame[col].astype(object).where(frame[col].notna(), None).tolist() for col in frame.columns}


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "data_dir": str(config.DATA_DIR)}


@app.get("/api/schedule/{year}")
def schedule(year: Year) -> dict:
    return {"year": year, "events": refresh.schedule(year)}


@app.get("/api/archive")
def archive_status() -> dict:
    return refresh.worker.status()


@app.post("/api/archive/{year}/{round_number}/{code}")
def prioritize(year: Year, round_number: Round, code: SessionCodePath) -> dict:
    job = (year, round_number, code)
    refresh.worker.prioritize(job)
    return refresh.worker.status()


@app.get("/api/sessions/{year}/{round_number}/{code}")
def session_meta(year: Year, round_number: Round, code: SessionCodePath) -> dict:
    meta = artifacts.read_meta(year, round_number, code)
    if meta is None:
        raise HTTPException(404, f"Session {year} R{round_number} {code} has not been prepared yet")
    return meta


def _coverage(meta: dict) -> dict:
    """How many of the session's timed laps have aligned telemetry (position data can have holes)."""
    quality = meta.get("quality", {})
    return {"aligned_laps": quality.get("laps_total"), "timing_laps": quality.get("timing_laps")}


@app.get("/api/cars/{year}/{round_number}/{code}")
def cars_view(year: Year, round_number: Round, code: SessionCodePath, basis: str | None = None) -> dict:
    """Team-by-team comparison. `basis` is best (fastest lap) or median (clean-lap pace)."""
    meta = artifacts.read_meta(year, round_number, code)
    laps = artifacts.read_laps(year, round_number, code)
    circuit = round_mod.read_circuit(year, round_number)
    corners = artifacts.read_corners(year, round_number, code)
    lapstats = artifacts.read_lapstats(year, round_number, code)
    if any(item is None for item in (meta, laps, circuit, corners, lapstats)):
        raise HTTPException(404, "This session has not been prepared yet")
    if basis is None:
        basis = "median" if code in ("R", "S") else "best"
    if basis not in ("best", "median"):
        raise HTTPException(422, "basis must be best or median")
    colors = {d["team"]: d["color"] for d in meta["drivers"]}
    drivers = cars.driver_rows(circuit["windows"], laps, corners, lapstats, basis)
    teams = cars.team_rows(drivers, colors, basis)
    for team in teams:  # members carry per-driver detail; drop the heavy nested copies
        team["members"] = [
            {k: m[k] for k in ("driver", "laps", "lap_time", "median_lap_time", "times", "top_speed")}
            for m in team["members"]
        ]
    return {
        "basis": basis,
        "labels": cars.LABELS,
        "reference_team": teams[0]["team"] if teams else None,
        "teams": teams,
        "noise_floor_s": meta.get("noise_floor_s"),
        "coverage": _coverage(meta),
    }


@app.get("/api/race/{year}/{round_number}/{code}")
def race_view(year: Year, round_number: Round, code: SessionCodePath) -> dict:
    """Race story: laps, gaps, stints, pit stops, neutralisations, overtakes, degradation."""
    meta = artifacts.read_meta(year, round_number, code)
    race = artifacts.read_race(year, round_number, code)
    if meta is None or race is None:
        raise HTTPException(404, "Race data for this session has not been prepared yet")
    drivers = [
        {
            k: d[k]
            for k in (
                "abbr",
                "number",
                "name",
                "team",
                "color",
                "position",
                "classified",
                "grid",
                "status",
                "points",
            )
        }
        for d in meta["drivers"]
    ]
    return {**race, "drivers": drivers, "event": meta["event"], "session": meta["name"]}


@app.get("/api/turns/{year}/{round_number}/{code}")
def field_view(
    year: Year, round_number: Round, code: SessionCodePath, basis: Literal["best", "pace"] = "best"
) -> dict:
    circuit = round_mod.read_circuit(year, round_number)
    laps = artifacts.read_laps(year, round_number, code)
    samples = artifacts.read_samples(year, round_number, code)
    meta = artifacts.read_meta(year, round_number, code)
    if any(v is None for v in [circuit, laps, samples, meta]):
        raise HTTPException(404, "Session unavailable")
    return {
        "turns": turns.leaderboard(circuit, laps, samples, basis),
        "noise": max(0.03, meta.get("noise_floor_s") or 0),
    }


@app.get("/api/track/{year}/{round_number}")
def track_view(
    year: Year,
    round_number: Round,
    session: Annotated[str | None, Query(pattern=r"^(FP1|FP2|FP3|SQ|S|Q|R)$")] = None,
) -> dict:
    """What the circuit demands and which stretches separate the cars."""
    circuit = round_mod.read_circuit(year, round_number)
    available = artifacts.available_sessions(year).get(round_number, [])
    if circuit is None or not available:
        raise HTTPException(404, "This circuit has not been prepared yet")
    code = (
        session
        if session in available
        else next((c for c in ("Q", "SQ", "R", "S", "FP3", "FP2", "FP1") if c in available), available[0])
    )
    meta = artifacts.read_meta(year, round_number, code)
    laps = artifacts.read_laps(year, round_number, code)
    corners = artifacts.read_corners(year, round_number, code)
    lapstats = artifacts.read_lapstats(year, round_number, code)
    if any(item is None for item in (meta, laps, corners, lapstats)):
        raise HTTPException(404, "This session has not been prepared yet")
    basis = "median" if code in ("R", "S") else "best"
    drivers = cars.driver_rows(circuit["windows"], laps, corners, lapstats, basis)
    frame = corners.reset_index()
    frame = frame.merge(laps[laps["comparable"]][["driver", "lap"]], on=["driver", "lap"])
    rows = track.corner_table(circuit["windows"], frame, track.team_window_times(drivers))
    return {
        "session": code,
        "sessions": available,
        "event": meta["event"],
        "length": circuit["length"],
        "sector_lines": circuit["sector_lines"],
        "outline": meta["circuit"]["outline"],
        "rotation": meta["circuit"]["rotation"],
        "corners": circuit["corners"],
        "windows": circuit["windows"],
        "profile": circuit.get("profile"),
        "facts": track.facts(circuit["windows"], circuit["length"], lapstats, laps),
        "table": rows,
        "teams_compared": len({d["team"] for d in drivers}),
        "coverage": _coverage(meta),
    }


@app.get("/api/season/{year}")
def season_view(year: Year) -> dict:
    path = config.DERIVED_DIR / str(year) / "season.json"
    if not path.exists():
        raise HTTPException(404, 'No season summary yet; run "npm run season" to build it')
    return json.loads(path.read_text())


@app.get("/api/circuit/{year}/{round_number}")
def circuit_info(year: Year, round_number: Round) -> dict:
    circuit = round_mod.read_circuit(year, round_number)
    if circuit is None:
        raise HTTPException(404, "Circuit windows have not been built yet; run the sync for this round")
    return circuit


@app.get("/api/sessions/{year}/{round_number}/{code}/laps")
def session_laps(year: Year, round_number: Round, code: SessionCodePath) -> dict:
    laps = artifacts.read_laps(year, round_number, code)
    if laps is None:
        raise HTTPException(404, "Session has not been prepared yet")
    stats = artifacts.read_lapstats(year, round_number, code)
    if stats is not None:
        laps = laps.copy()
        laps["comparable"] &= pd.MultiIndex.from_frame(laps[["driver", "lap"]]).isin(
            pd.MultiIndex.from_frame(stats[["driver", "lap"]])
        )
    return {"columns": _nullable(laps), "count": len(laps)}


@app.get("/api/duel/{year}/{round_number}")
def duel_view(
    year: Year,
    round_number: Round,
    laps: str = Query(..., description="Comma-separated code:driver:lap, e.g. Q:RUS:25,Q:LEC:30"),
) -> dict:
    refs = []
    for token in laps.split(","):
        match = LAP_REF.match(token.strip())
        if not match:
            raise HTTPException(422, f"Bad lap reference '{token}', expected code:driver:lap")
        refs.append((match["code"], match["driver"], int(match["lap"])))
    if not 2 <= len(refs) <= 4:
        raise HTTPException(422, "Pick two to four laps")

    profiles, rows, tables, lap_records, summaries = [], [], [], [], []
    length = None
    first_meta = None
    noise_floor = 0.03
    circuit = round_mod.read_circuit(year, round_number)
    for code, driver, lap in refs:
        meta = artifacts.read_meta(year, round_number, code)
        table = artifacts.read_laps(year, round_number, code)
        samples = artifacts.read_samples(year, round_number, code)
        if meta is None or table is None or samples is None:
            raise HTTPException(404, f"Session {code} has not been prepared yet")
        if first_meta is None:
            first_meta = meta
        elif not artifacts.same_reference_frame(first_meta, meta):
            raise HTTPException(
                409,
                f"Sessions {refs[0][0]} and {code} were aligned to different reference lines; "
                f"sync {code} again to compare them",
            )
        length = meta["circuit"]["length"]
        noise_floor = max(noise_floor, meta.get("noise_floor_s") or 0.0)
        row = table[(table["driver"] == driver) & (table["lap"] == lap)]
        if row.empty or (driver, lap) not in samples.index:
            raise HTTPException(404, f"No aligned telemetry for {driver} lap {lap} in {code}")
        row = row.iloc[0]
        if not row["comparable"]:
            raise HTTPException(422, f"{driver} lap {lap} is not a verified flying lap")
        sector_lines = circuit["sector_lines"] if circuit else meta["circuit"]["sector_lines"]
        anchors = lap_anchors(row, sector_lines)
        profile = make_profile(samples.loc[(driver, lap)], float(row["lap_time"]), length, anchors=anchors)
        if profile is None:
            raise HTTPException(422, f"{driver} lap {lap} has no official lap time or too little telemetry")
        weather = meta["weather"]
        w = min(weather, key=lambda item: abs((item["t"] or 0) - float(row["t_start"]))) if weather else None
        driver_meta = next((d for d in meta["drivers"] if d["abbr"] == driver), {})
        profiles.append(profile)
        corner_frame = artifacts.read_corners(year, round_number, code)
        lapstats = artifacts.read_lapstats(year, round_number, code)
        if corner_frame is not None and (driver, lap) in corner_frame.index:
            tables.append(corner_frame.loc[(driver, lap)].reset_index(drop=True))
        stats_row = None
        if lapstats is not None:
            match = lapstats[(lapstats["driver"] == driver) & (lapstats["lap"] == lap)]
            stats_row = (
                None
                if match.empty
                else match.iloc[0].drop(["driver", "lap"]).astype(float).round(4).to_dict()
            )
        summaries.append(stats_row)
        lap_records.append(
            {
                "session": code,
                "compound": row["compound"],
                "tyre_life": None if pd.isna(row["tyre_life"]) else float(row["tyre_life"]),
                "track_status": row["track_status"],
            }
        )
        rows.append(
            {
                "ref": f"{code}:{driver}:{lap}",
                "session": code,
                "driver": driver,
                "name": driver_meta.get("name"),
                "team": row["team"],
                "color": driver_meta.get("color"),
                "lap": lap,
                "lap_time": profile.lap_time,
                "compound": row["compound"],
                "tyre_life": None if pd.isna(row["tyre_life"]) else float(row["tyre_life"]),
                "track_status": row["track_status"],
                "quality": row["quality"],
                "retime_residual_s": None
                if pd.isna(row["retime_residual_s"])
                else float(row["retime_residual_s"]),
                "comparable": bool(row["comparable"]),
                "weather": w,
                "source": meta.get("source", "FastF1"),
                "sectors": [row.get(f"sector{i}") for i in (1, 2, 3)],
                "accel": _round(turns.acceleration(profile), 2),
                "speed": _round(profile.speed, 1),
                "throttle": _round(profile.throttle, 0),
                "brake": profile.brake.astype(int).tolist(),
                "gear": profile.gear.astype(int).tolist(),
                "rpm": _round(profile.rpm, 0),
                "t": _round(profile.t, 3),
                "x": _round(profile.x, 1),
                "y": _round(profile.y, 1),
            }
        )

    reference = profiles[0]
    deltas, gains = [], []
    for other in profiles[1:]:
        deltas.append(_round(duel.delta_time(reference, other), 3))
        g = duel.segment_gains(reference, other, length)
        gains.append({"edges": _round(g["edges"], 1), "loss": _round(g["loss"], 3)})
    # Laps are named by driver; when a driver appears twice (two of their own laps) the session and
    # lap number are added so every label on screen is unambiguous.
    drivers_seen = [r["driver"] for r in rows]
    for r in rows:
        r["label"] = (
            r["driver"]
            if drivers_seen.count(r["driver"]) == 1
            else f"{r['driver']} {r['session']} L{r['lap']}"
        )

    analysis = None
    if circuit and len(tables) == len(rows):
        names = (rows[0]["label"], rows[1]["label"])
        context = explain.lap_context(lap_records[0], lap_records[1])
        breakdown = explain.type_breakdown(circuit["windows"], tables)
        analysis = {
            "windows": circuit["windows"],
            "context": {"like_for_like": context.like_for_like, "reasons": context.reasons},
            "comparison": explain.compare_windows(
                circuit["windows"], tables[0], tables[1], names, noise_floor, context
            ),
            "breakdown": breakdown,
            "headline": explain.headline(
                names, breakdown["times"], breakdown["labels"], noise_floor, breakdown["counts"]
            ),
            "metrics": [
                {
                    col: [None if pd.isna(v) else round(float(v), 3) for v in table[col]]
                    for col in table.columns
                    if col != "window"
                }
                for table in tables
            ],
            "summaries": summaries,
        }
    return {
        "year": year,
        "round": round_number,
        "length": length,
        "step": float(reference.s[1] - reference.s[0]),
        "s": _round(reference.s, 1),
        "laps": rows,
        "delta": deltas,
        "segments": gains,
        "noise_floor_s": noise_floor,
        "turns": turns.compare(circuit, profiles) if circuit else [],
        "sector_lines": circuit.get("sector_lines") if circuit else None,
        "analysis": analysis,
    }


def mount_web(dist: Path) -> None:
    """Serve the built web app, with index.html for any route the browser router owns."""
    if not dist.exists():
        return
    root = dist.resolve()
    index = root / "index.html"
    if (root / "assets").exists():
        app.mount("/assets", StaticFiles(directory=root / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(404, "No such API route")
        candidate = (root / path).resolve()
        # Only files inside the build folder are ever served (no path traversal).
        if path and candidate.is_file() and root in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(index)
