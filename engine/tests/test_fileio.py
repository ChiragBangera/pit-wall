"""Derived files are written whole or not at all, and are valid JSON for every reader."""

import json
import math

import numpy as np
import pandas as pd
import pytest

from f1engine import fileio


def strict_load(path):
    def refuse(token):
        raise AssertionError(f"non-standard JSON token {token}")

    return json.loads(path.read_text(), parse_constant=refuse)


def test_non_finite_numbers_and_numpy_types_are_written_as_valid_json(tmp_path):
    payload = {
        "lap_time": [90.1, float("nan"), np.float64("inf"), np.float32(88.5)],
        "position": np.int64(3),
        "flag": np.bool_(True),
        "array": np.array([1.0, np.nan]),
        "missing": pd.NA,
        "nested": {"x": (1, float("-inf"))},
    }
    path = tmp_path / "out.json"
    fileio.write_json(path, payload)
    assert strict_load(path) == {
        "lap_time": [90.1, None, None, 88.5],
        "position": 3,
        "flag": True,
        "array": [1.0, None],
        "missing": None,
        "nested": {"x": [1, None]},
    }


def test_a_failed_write_keeps_the_previous_file_and_leaves_no_partial(tmp_path):
    path = tmp_path / "meta.json"
    fileio.write_json(path, {"version": 1})
    with pytest.raises(TypeError):
        fileio.write_json(path, {"version": 2, "bad": object()})
    assert strict_load(path) == {"version": 1}
    assert [p.name for p in tmp_path.iterdir()] == ["meta.json"]


def test_parquet_round_trip_creates_folders(tmp_path):
    frame = pd.DataFrame({"lap": [1, 2], "t": [90.0, math.nan]})
    path = tmp_path / "a" / "b" / "laps.parquet"
    fileio.write_parquet(path, frame)
    back = pd.read_parquet(path)
    assert back["lap"].tolist() == [1, 2]
    assert [p.name for p in path.parent.iterdir()] == ["laps.parquet"]
