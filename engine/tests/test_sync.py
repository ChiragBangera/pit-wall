"""`sync` must say when a race or sprint lacks race analytics, without throwing the telemetry away."""

import argparse
import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from f1engine import cli, config
from f1engine.derive import artifacts, reference
from f1engine.derive import laps as laps_mod
from f1engine.derive import round as round_mod
from f1engine.ingest import loader


def aligned_session():
    samples = pd.DataFrame(
        {
            "driver": ["AAA"] * 3,
            "lap": [1, 1, 1],
            "t_lap": [0.0, 0.3, 0.6],
            "s": [0.0, 20.0, 40.0],
            "speed": [200.0, 210.0, 220.0],
            "throttle": [100.0, 100.0, 100.0],
            "brake": [False, False, False],
            "gear": [7, 7, 7],
            "rpm": [11000.0, 11100.0, 11200.0],
            "x": [0.0, 20.0, 40.0],
            "y": [0.0, 0.0, 0.0],
            "lateral": [0.1, 0.1, 0.1],
        }
    )
    return SimpleNamespace(laps=pd.DataFrame({"driver": ["AAA"], "lap": [1]}), samples=samples)


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DERIVED_DIR", tmp_path)
    monkeypatch.setattr(artifacts, "build_meta", lambda *a: {"drivers": []})
    return tmp_path


def test_write_session_reports_missing_race_analytics_and_keeps_the_previous_file(data_dir, monkeypatch):
    folder = artifacts.session_dir(2026, 16, "R")
    folder.mkdir(parents=True)
    (folder / "race.json").write_text(json.dumps({"from": "an earlier sync"}))

    def broken(*_a):
        raise ConnectionError("archive dropped the connection")

    monkeypatch.setattr(artifacts.race_mod, "build_race", broken)
    directory, race_written = artifacts.write_session(None, aligned_session(), 2026, 16, "R")
    assert directory == folder and race_written is False
    assert (folder / "meta.json").exists() and (folder / "samples.parquet").exists()
    assert json.loads((folder / "race.json").read_text()) == {"from": "an earlier sync"}

    monkeypatch.setattr(artifacts.race_mod, "build_race", lambda *_a: {"pace": []})
    _, race_written = artifacts.write_session(None, aligned_session(), 2026, 16, "R")
    assert race_written is True


@pytest.fixture
def fake_pipeline(monkeypatch):
    """All that sync calls, without FastF1 or the network. `written[code]`: was race.json written."""
    written: dict[str, bool] = {}
    monkeypatch.setattr(cli, "write_schedule", lambda year: None)
    monkeypatch.setattr(cli, "_quiet_fastf1", lambda: None)
    monkeypatch.setattr(loader, "load_session", lambda year, number, code: code)
    monkeypatch.setattr(reference, "get_reference", lambda session: ("circuit", None))
    monkeypatch.setattr(laps_mod, "align_session", lambda session, ref, circuit: session)
    monkeypatch.setattr(
        laps_mod,
        "quality_report",
        lambda aligned: {"laps_total": 10, "clean_good_or_ok_share": np.float64(1.0)},
    )
    monkeypatch.setattr(
        artifacts,
        "write_session",
        lambda session, aligned, year, number, code: (config.DERIVED_DIR / code, written[code]),
    )
    monkeypatch.setattr(round_mod, "build_round", lambda year, number: None)
    return written


def run_sync(sessions: str) -> int:
    return cli.cmd_sync(argparse.Namespace(year=2026, round=16, sessions=sessions))


def test_sync_fails_when_the_race_has_no_race_analytics(fake_pipeline, capsys):
    fake_pipeline.update({"Q": True, "R": False})
    assert run_sync("Q,R") == 1
    out = capsys.readouterr().out
    assert "R16 R: race analytics were not written" in out
    assert "R16: R did not finish" in out


def test_sync_only_warns_for_practice_and_qualifying(fake_pipeline, capsys):
    fake_pipeline.update({"FP1": False, "Q": False, "R": True})
    assert run_sync("FP1,Q,R") == 0
    out = capsys.readouterr().out
    assert "R16 FP1: race analytics were not written" in out
    assert "did not finish" not in out
