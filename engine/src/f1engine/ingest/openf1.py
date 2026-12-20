"""OpenF1 historical sessions, adapted to the engine's FastF1-shaped inputs."""

from __future__ import annotations

import io
import json
import logging
import re
import time
from datetime import UTC, datetime, timedelta
from functools import partial
from types import SimpleNamespace

import pandas as pd
import requests
from fastf1.mvapi import get_circuit_info

from f1engine import config, fileio
from f1engine.derive.artifacts import SESSION_NAMES

log = logging.getLogger(__name__)
_last = 0.0
_http = requests.Session()


def _request(name: str, params: dict) -> requests.Response:
    global _last
    for attempt in range(3):
        time.sleep(max(0, _last + 1.1 - time.monotonic()))
        _last = time.monotonic()
        response = _http.get(f"https://api.openf1.org/v1/{name}", params=params, timeout=(8, 75))
        if response.status_code not in (429, 502, 503, 504):
            break
        if attempt < 2:
            time.sleep(10 * (attempt + 1))
    response.raise_for_status()
    return response


def calendar(year: int) -> list[dict]:
    meetings = _request("meetings", {"year": year}).json()
    sessions = _request("sessions", {"year": year}).json()
    return events_from_rows(meetings, sessions)


def events_from_rows(meetings: list[dict], sessions: list[dict]) -> list[dict]:
    codes = {name: code for code, name in SESSION_NAMES.items()}
    codes["Sprint Shootout"] = "SQ"
    events = []
    for m in sorted(meetings, key=lambda x: x["date_start"]):
        if m.get("is_cancelled") or "testing" in m["meeting_name"].lower():
            continue
        weekend = []
        for s in sorted(sessions, key=lambda x: x["date_start"]):
            code = codes.get(s["session_name"])
            if not code or s["meeting_key"] != m["meeting_key"] or s.get("is_cancelled"):
                continue
            weekend.append(
                dict(
                    code=code,
                    name=s["session_name"],
                    start=s["date_start"],
                    end=s.get("date_end"),
                    key=s["session_key"],
                )
            )
        if not weekend:
            continue
        events.append(
            dict(
                round=len(events) + 1,
                name=m["meeting_name"],
                location=m["location"],
                country=m["country_name"],
                date=m["date_end"][:10],
                circuit_key=m["circuit_key"],
                format="sprint" if any(s["code"] == "S" for s in weekend) else "conventional",
                sessions=weekend,
            )
        )
    return events


def _feed(key: int, name: str, *, fresh: bool = False) -> list[dict]:
    path = config.RAW_DIR / "openf1" / str(key) / f"{name}.json"
    if not fresh and path.exists() and time.time() - path.stat().st_mtime < 86400:
        return json.loads(path.read_text())
    rows = _request(name, {"session_key": key}).json()
    if rows:
        fileio.write_json(path, rows)
    return rows


def _batch(key: int, name: str, numbers: list[int]) -> pd.DataFrame:
    # The unfiltered session can be too large for the public API, especially for a race.
    path = config.RAW_DIR / "openf1" / str(key) / f"{name}-{'-'.join(map(str, numbers))}.parquet"
    if path.exists():
        return pd.read_parquet(path)
    try:
        r = _request(name, {"session_key": key, "driver_number": numbers, "csv": "true"})
    except requests.HTTPError as exc:
        if exc.response.status_code != 422 or len(numbers) == 1:
            raise
        mid = len(numbers) // 2
        return pd.concat([_batch(key, name, part) for part in (numbers[:mid], numbers[mid:])])
    frame = pd.read_csv(io.BytesIO(r.content))
    if frame.empty or not (frame["session_key"] == key).all():
        raise ValueError(f"Waiting for {name} for session {key}")
    frame["date"] = pd.to_datetime(frame.date, format="ISO8601", utc=True)
    fileio.write_parquet(path, frame)
    return frame


def streams(key: int, name: str, numbers: list[int], origin: pd.Timestamp) -> dict:
    size = 3 if name == "car_data" else 4
    result = {}
    for i in range(0, len(numbers), size):
        frame = _batch(key, name, numbers[i : i + size]).rename(
            columns={
                "x": "X",
                "y": "Y",
                "speed": "Speed",
                "throttle": "Throttle",
                "brake": "Brake",
                "n_gear": "nGear",
                "rpm": "RPM",
            }
        )
        # Some feeds include a previous weekend's samples under the new session key.
        # Keep pre-session running and allow for a long red flag or postponed start.
        keep = frame.date.between(origin - timedelta(minutes=30), origin + timedelta(hours=12))
        frame = frame.loc[keep].copy()
        frame["SessionTime"] = frame.date - origin
        if name == "car_data":
            frame = frame[frame.Brake.isin([0, 100]) & frame.Speed.notna()]
        for n, group in frame.groupby("driver_number"):
            result[str(n)] = group.sort_values("SessionTime").reset_index(drop=True)
    return result


def _control(messages, origin):
    deleted = set()
    flags, changes, sectors = [], [], set()
    global_flag, last = "1", None
    for m in sorted(messages, key=lambda x: x["date"]):
        t = pd.Timestamp(m["date"])
        text = m["message"]
        flags.append(
            dict(
                Time=t,
                Category=m["category"],
                Message=text,
                Flag=m["flag"],
                Scope=m["scope"],
                Sector=m["sector"],
                RacingNumber=m["driver_number"],
                Lap=m["lap_number"],
            )
        )
        lap = re.search(r"\bLAP (\d+)", text)
        car = re.search(r"\bCAR (\d+)", text)
        if lap and car:
            key = int(car[1]), int(lap[1])
            if "DELETED" in text:
                deleted.add(key)
            elif "REINSTATED" in text:
                deleted.discard(key)
        if text in ("TRACK CLEAR", "SESSION STARTED", "GREEN FLAG"):
            sectors.clear()
            global_flag = "1"
        elif "VSC DEPLOYED" in text or "VIRTUAL SAFETY CAR DEPLOYED" in text:
            global_flag = "6"
        elif "SAFETY CAR DEPLOYED" in text:
            global_flag = "4"
        elif text in ("RED FLAG", "SESSION ABORTED"):
            global_flag = "5"
        elif m["flag"] in ("YELLOW", "DOUBLE YELLOW"):
            sectors.add(m["sector"])
        elif m["flag"] == "CLEAR":
            sectors.discard(m["sector"])
        status = "2" if global_flag == "1" and sectors else global_flag
        if status != last:
            changes.append(dict(Time=t - origin, Status=status, Message=text))
            last = status
    return pd.DataFrame(flags), pd.DataFrame(changes), deleted


def _timing(rows, results, origin, stints, status, deleted, pits, positions):
    people = {int(r.DriverNumber): r for r in results.itertuples()}
    tyres = {
        (s["driver_number"], n): s
        for s in stints
        for n in range(s["lap_start"], (s.get("lap_end") or s["lap_start"]) + 1)
    }
    out = {(r["driver_number"], r["lap_number"]) for r in rows if r["is_pit_out_lap"]}
    changes = list(status.itertuples())
    history = {}
    for p in sorted(positions, key=lambda p: p["date"]):
        history.setdefault(p["driver_number"], []).append((pd.Timestamp(p["date"]) - origin, p["position"]))
    times = []
    for r in rows:
        number, lap = r["driver_number"], r["lap_number"]
        person = people.get(number)
        if person is None:
            continue
        start = pd.Timestamp(r["date_start"]) - origin if r["date_start"] else pd.NaT
        duration = pd.to_timedelta(r["lap_duration"], unit="s") if r["lap_duration"] else pd.NaT
        end = start + duration
        sectors = [r[f"duration_sector_{i}"] for i in range(1, 4)]
        flags = [s.Status for s in changes if s.Time <= start][-1:]
        flags.extend(s.Status for s in changes if start < s.Time <= end)
        track = "".join(dict.fromkeys(flags))
        pit = pits.get((number, lap))
        pit_in = (number, lap + 1) in out or pit is not None
        stint = tyres.get((number, lap), {})
        age = stint.get("tyre_age_at_start")
        valid = (
            pd.notna(start)
            and all(sectors)
            and r["lap_duration"] is not None
            and abs(sum(sectors) - r["lap_duration"]) <= 0.02
            and track in ("1", "2", "12", "21")
            and not pit_in
            and not r["is_pit_out_lap"]
            and (number, lap) not in deleted
        )
        position = next((pos for t, pos in reversed(history.get(number, [])) if t <= end), None)
        times.append(
            dict(
                Driver=person.Abbreviation,
                DriverNumber=str(number),
                Team=person.TeamName,
                LapNumber=lap,
                LapStartTime=start,
                LapTime=duration,
                Time=end,
                Position=position,
                PitInTime=(pd.Timestamp(pit["date"]) - origin if pit else start) if pit_in else pd.NaT,
                PitOutTime=start if r["is_pit_out_lap"] else pd.NaT,
                TrackStatus=track,
                IsAccurate=valid,
                Deleted=(number, lap) in deleted,
                Stint=stint.get("stint_number"),
                Compound=stint.get("compound"),
                TyreLife=age + lap - stint["lap_start"] + 1 if age is not None else None,
                FreshTyre=age == 0 if age is not None else None,
                SpeedI1=r.get("i1_speed"),
                SpeedI2=r.get("i2_speed"),
                SpeedFL=float("nan"),
                SpeedST=r.get("st_speed"),
                **{
                    f"Sector{i + 1}Time": pd.to_timedelta(v, unit="s") if v else pd.NaT
                    for i, v in enumerate(sectors)
                },
            )
        )
    return pd.DataFrame(times).drop_duplicates(["Driver", "LapNumber"], keep="last")


class PendingArchive(ValueError):
    """A delayed session may still be running past its scheduled finish."""


class NoFlyingLaps(PendingArchive):
    """A completed practice session only has installation or pit laps."""


def _classification(position: int | float | str | None) -> tuple[int | float | None, str | None]:
    # OpenF1 sometimes uses a status string such as "RT" in the position field.
    if position is None or isinstance(position, (int, float)):
        return position, None
    if position.isdecimal():
        return int(position), None
    return None, position


def load(year: int, event: dict, weekend_session: dict):
    key = int(weekend_session["key"])
    origin = pd.Timestamp(weekend_session["start"])
    when = weekend_session.get("end")
    race = weekend_session["code"] in ("R", "S")
    now = datetime.now(UTC)
    expected = datetime.fromisoformat(when) if when else origin + timedelta(hours=4 if race else 2)
    if expected + timedelta(minutes=15) > now:
        raise PendingArchive("Waiting for the session archive")
    recent = now < expected + timedelta(hours=6)
    feed = partial(_feed, key, fresh=recent)
    messages = feed("race_control")
    if recent:
        completed = [
            pd.Timestamp(m["date"])
            for m in messages
            if m["message"] in ("SESSION FINISHED", "CHEQUERED FLAG")
        ]
        if not completed or max(completed) + timedelta(minutes=15) > now:
            raise PendingArchive("Waiting for confirmed session finish")
    drivers = feed("drivers")
    laps = feed("laps")
    if not drivers or not laps or not messages:
        raise ValueError("Waiting for historical timing and race control")
    marker = config.RAW_DIR / "openf1" / str(key) / "no-flying-laps.json"
    if (
        not recent
        and weekend_session["code"].startswith("FP")
        and any(m["message"] == "SESSION FINISHED" for m in messages)
        and not any(r.get("lap_duration") and not r.get("is_pit_out_lap") for r in laps)
    ):
        # A later correction can still supply timing. Recheck once the 24h feed cache expires.
        fileio.write_json(marker, {"retry_at": (now + timedelta(days=1)).isoformat()})
        raise NoFlyingLaps("No completed flying lap in the published practice data")
    marker.unlink(missing_ok=True)
    classification = {r["driver_number"]: r for r in feed("session_result")}
    if recent and not classification:
        raise PendingArchive("Waiting for published results")
    people = []
    for d in drivers:
        n = d["driver_number"]
        result = classification.get(n, {})
        position, status = _classification(result.get("position"))
        q = result.get("duration")
        splits = q if isinstance(q, list) else []
        people.append(
            dict(
                DriverNumber=str(n),
                Abbreviation=d["name_acronym"],
                FullName=f"{d['first_name']} {d['last_name']}",
                TeamName=d["team_name"],
                TeamColor=d["team_colour"],
                Position=position,
                Points=result.get("points"),
                Status=next((k.upper() for k in ("dnf", "dns", "dsq") if result.get(k)), status),
                **{f"Q{i + 1}": v for i, v in enumerate(splits)},
            )
        )
    results = pd.DataFrame(people).sort_values("Position")
    controls, status, deleted = _control(messages, origin)
    pits = {(p["driver_number"], p["lap_number"]): p for p in feed("pit")} if race else {}
    times = _timing(
        laps,
        results,
        origin,
        feed("stints"),
        status,
        deleted,
        pits,
        feed("position") if race else [],
    )
    weather = pd.DataFrame(
        [
            dict(
                Time=pd.Timestamp(w["date"]) - origin,
                AirTemp=w["air_temperature"],
                TrackTemp=w["track_temperature"],
                Humidity=w["humidity"],
                Rainfall=w["rainfall"],
                WindSpeed=w["wind_speed"],
                WindDirection=w["wind_direction"],
            )
            for w in feed("weather")
        ]
    )
    numbers = sorted({int(n) for n in times.DriverNumber})
    return SimpleNamespace(
        source="OpenF1",
        name=weekend_session["name"],
        date=origin,
        t0_date=origin,
        results=results,
        event=pd.Series(
            dict(
                EventName=event["name"],
                OfficialEventName=event["name"],
                Country=event["country"],
                Location=event["location"],
                year=year,
            )
        ),
        get_circuit_info=partial(get_circuit_info, year=year, circuit_key=event["circuit_key"]),
        laps=times,
        weather_data=weather,
        track_status=status,
        race_control_messages=controls,
        open_pits=pits,
        car_data=streams(key, "car_data", numbers, origin),
        pos_data=streams(key, "location", numbers, origin),
    )
