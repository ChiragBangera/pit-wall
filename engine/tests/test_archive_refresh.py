"""The UI can open the last usable session throughout a season rollover."""

import json
from datetime import UTC, datetime, timedelta

import pandas as pd
import pytest

from f1engine import cli, config, refresh
from f1engine.ingest import openf1

NOW = datetime(2027, 1, 2, tzinfo=UTC)


def write_calendar(tmp_path, year, items):
    path = tmp_path / str(year) / "schedule.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps([{"round": 1, "sessions": items}]))
    return path


def session(code, start):
    return dict(code=code, start=start.isoformat(), end=(start + timedelta(hours=1)).isoformat())


def prepared(tmp_path, year, code):
    folder = tmp_path / str(year) / "R01" / code
    folder.mkdir(parents=True, exist_ok=True)
    for f in (
        "meta.json",
        "laps.parquet",
        "samples.parquet",
        "corners.parquet",
        "lapstats.parquet",
        "../circuit.json",
    ):
        (folder / f).write_text("{}")
    return folder


@pytest.fixture
def root(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DERIVED_DIR", tmp_path)
    return tmp_path


def test_rollover_and_partial_race_artifacts(root):
    write_calendar(root, 2026, [session("Q", NOW - timedelta(days=45))])
    prepared(root, 2026, "Q")
    write_calendar(
        root, 2027, [session("FP1", NOW - timedelta(hours=1)), session("R", NOW + timedelta(days=2))]
    )
    assert refresh.discover(NOW) == ([2027, 2026], [], (2026, 1, "Q"))
    assert refresh.discover(NOW + timedelta(minutes=30))[1] == [(2027, 1, "FP1")]
    prepared(root, 2027, "FP1")
    race = prepared(root, 2027, "R")
    later = NOW + timedelta(days=4)
    assert refresh.discover(later)[1:] == ([(2027, 1, "R")], (2027, 1, "FP1"))
    (race / "race.json").touch()
    assert refresh.discover(later)[1:] == ([], (2027, 1, "R"))


def test_queue_respects_priority_and_delayed_retries(root):
    write_calendar(
        root, 2027, [session(code, NOW - timedelta(hours=h)) for code, h in [("FP1", 9), ("Q", 5), ("R", 3)]]
    )
    worker = refresh.Refresher()
    assert worker.next_job(NOW) == (2027, 0, "calendar")
    worker.checked[(2027, 0, "calendar")] = NOW
    assert worker.next_job(NOW) == (2028, 0, "calendar")
    worker.checked[(2028, 0, "calendar")] = NOW
    assert worker.next_job(NOW) == (2027, 1, "R")
    worker.retry[(2027, 1, "R")] = NOW + refresh.RETRY
    worker.priority = (2027, 1, "FP1")
    assert worker.next_job(NOW) == (2027, 1, "FP1")
    assert worker.next_job(NOW) == (2027, 1, "Q")
    assert worker.next_job(NOW + refresh.RETRY) == (2027, 1, "R")


def test_empty_upstream_schedule_does_not_replace_a_cached_calendar(root, monkeypatch):
    path = write_calendar(root, 2027, [{**session("Q", NOW), "key": 123}])
    old = path.read_bytes()
    monkeypatch.setattr(openf1, "calendar", lambda year: [])
    cli.write_schedule(2027)
    assert path.read_bytes() == old


def test_cancelled_events_and_testing_do_not_increment_rounds():
    meeting = dict(
        date_start=NOW.isoformat(), date_end=NOW.isoformat(), location="A", country_name="X", circuit_key=4
    )
    meetings = [
        dict(meeting, meeting_name=name, meeting_key=i, is_cancelled=i == 2)
        for i, name in enumerate(["Testing", "First GP", "Cancelled GP", "Second GP"])
    ]
    sessions = [
        dict(meeting_key=i, date_start=NOW.isoformat(), session_key=i, session_name="Sprint Qualifying")
        for i in range(4)
    ]
    events = openf1.events_from_rows(meetings, sessions)
    assert [(e["round"], e["name"], e["sessions"][0]["code"]) for e in events] == [
        (1, "First GP", "SQ"),
        (2, "Second GP", "SQ"),
    ]


def test_openf1_control_does_not_clear_safety_car_on_sector_clear():
    def msg(i, text, flag=None):
        return dict(
            date=(NOW + timedelta(seconds=i)).isoformat(),
            message=text,
            flag=flag,
            sector=3,
            driver_number=None,
            lap_number=None,
            scope=None,
            category="Flag",
        )

    messages = [
        msg(0, "SESSION STARTED"),
        msg(1, "YELLOW", "YELLOW"),
        msg(2, "VSC DEPLOYED"),
        msg(3, "CLEAR IN TRACK SECTOR 3", "CLEAR"),
        msg(4, "TRACK CLEAR"),
        msg(5, "CAR 6 (ABC) TIME 1:20.300 DELETED - TRACK LIMITS LAP 4"),
        msg(6, "CAR 6 (ABC) LAP 4 WILL BE REINSTATED"),
        msg(7, "CAR 1 (XYZ) LAP 5 DELETED"),
    ]
    _, changes, deleted = openf1._control(messages, pd.Timestamp(NOW))
    assert deleted == {(1, 5)}
    assert changes.Status.tolist() == ["1", "2", "6", "1"]


def test_openf1_timing_checks_flags_sectors_pits_and_deletions():
    rows = [
        dict(
            lap_number=i,
            driver_number=5,
            date_start=(NOW + timedelta(seconds=i * 90)).isoformat(),
            is_pit_out_lap=i == 3,
            lap_duration=90,
            duration_sector_1=30,
            duration_sector_2=30,
            duration_sector_3=29 if i == 4 else 30,
        )
        for i in range(1, 7)
    ]
    results = pd.DataFrame([dict(DriverNumber="5", Abbreviation="ABC", TeamName="A")])
    status = pd.DataFrame({"Time": pd.to_timedelta([0, 550], unit="s"), "Status": ["1", "4"]})
    stints = [
        dict(driver_number=5, lap_start=1, lap_end=6, compound="SOFT", tyre_age_at_start=2, stint_number=1)
    ]
    laps = openf1._timing(rows, results, pd.Timestamp(NOW), stints, status, {(5, 5)}, {}, [])
    assert laps.IsAccurate.tolist() == [True, False, False, False, False, False]
    assert laps.TyreLife.iloc[0] == 3
    assert laps.TrackStatus.iloc[-1] == "14"


def test_calendar_conflict_preserves_prepared_weekend(root, monkeypatch):
    path = write_calendar(root, 2027, [{**session("Q", NOW), "key": 123}])
    prepared(root, 2027, "Q")
    old = [{**json.loads(path.read_text())[0], "country": "Spain", "circuit_key": 1}]
    path.write_text(json.dumps(old))
    monkeypatch.setattr(openf1, "calendar", lambda year: [dict(old[0], circuit_key=2)])
    assert not cli.write_schedule(2027)
    assert json.loads(path.read_text()) == old


def test_delayed_finish_waits_for_final_control_message(monkeypatch):
    now = datetime.now(UTC)
    item = dict(session("FP1", now - timedelta(minutes=100)), key=1)

    def feed(key, name, fresh):
        assert fresh and name == "race_control"
        return [{"message": "SESSION STARTED", "date": item["start"]}]

    monkeypatch.setattr(openf1, "_feed", feed)
    with pytest.raises(openf1.PendingArchive):
        openf1.load(now.year, {}, item)


def test_car_signal_check_keeps_timing_and_excludes_stale_or_missing_feeds():
    from f1engine.derive.laps import screen_signals

    laps = pd.DataFrame(
        [
            dict(driver="ABC", lap=i, comparable=True, tel_duration=10, path_error=0.10 if i == 4 else 0.02)
            for i in range(1, 7)
        ]
    )
    samples = pd.DataFrame(
        [
            dict(
                driver="ABC",
                lap=i,
                t_lap=t / 4,
                speed=66 if i == 2 else 120 + t,
                rpm=8000,
                throttle=None if i == 3 and 5 < t < 20 else 90,
            )
            for i in range(1, 6)
            for t in range(40)
            if i != 5 or t < 28
        ]
    )
    out = screen_signals(laps, samples)
    assert out.timing_valid.all()
    assert out.comparable.tolist() == [True, False, False, False, False, False]
    assert laps.comparable.all()


def test_timing_only_session_is_not_queued_forever(root):
    write_calendar(root, 2027, [session("FP1", NOW - timedelta(hours=6))])
    folder = prepared(root, 2027, "FP1")
    (folder / "meta.json").write_text('{"timing_only":true}')
    for f in ("corners.parquet", "lapstats.parquet", "../circuit.json"):
        (folder / f).unlink()
    assert refresh.discover(NOW) == ([2027], [], (2027, 1, "FP1"))


def test_retired_driver_does_not_break_position_sorting():
    assert openf1._classification("RT") == (None, "RT")
    assert openf1._classification("12") == (12, None)
    assert openf1._classification(1) == (1, None)
    assert openf1._classification(None) == (None, None)


def test_practice_with_only_outlaps_is_rechecked_daily(root, monkeypatch):
    now = datetime.now(UTC)
    item = dict(session("FP1", now - timedelta(days=2)), key=1234)
    write_calendar(root, now.year, [item])
    monkeypatch.setattr(config, "RAW_DIR", root / "raw")
    data = {
        "race_control": [{"message": "SESSION FINISHED"}],
        "drivers": [{"driver_number": 7}],
        "laps": [{"is_pit_out_lap": True, "lap_duration": 1800}, {"lap_duration": None}],
    }
    monkeypatch.setattr(openf1, "_feed", lambda key, name, fresh: data[name])
    with pytest.raises(openf1.NoFlyingLaps):
        openf1.load(now.year, {}, item)
    job = (now.year, 1, "FP1")
    assert refresh.discover(now)[1:] == ([], None)
    worker = refresh.Refresher()
    worker.retry[job] = now + refresh.RETRY
    assert worker.status()["failed"] == []
    assert refresh.discover(now + timedelta(hours=25))[1] == [job]
    assert "no_laps_retry_at" in refresh.schedule(now.year)[0]["sessions"][0]
    prepared(root, now.year, "FP1")
    assert "no_laps_retry_at" not in refresh.schedule(now.year)[0]["sessions"][0]
    assert refresh.discover(now)[2] == job


@pytest.mark.parametrize("name", ["car_data", "location"])
def test_stream_drops_stale_samples_under_the_same_session_key(monkeypatch, name):
    samples = pd.DataFrame(
        {
            "date": [NOW - timedelta(days=12), NOW, NOW + timedelta(seconds=4)],
            "driver_number": [12, 12, 12],
            "speed": [300, 20, 30],
            "brake": [0, 0, 0],
        }
    )
    monkeypatch.setattr(openf1, "_batch", lambda key, feed, numbers: samples)
    streams = openf1.streams(123, name, [12], pd.Timestamp(NOW))
    assert streams["12"].SessionTime.dt.total_seconds().tolist() == [0, 4]
