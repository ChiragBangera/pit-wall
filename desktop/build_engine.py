"""Freeze the engine for this machine and name it for Tauri's native target."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "desktop" / ".build"
BINS = ROOT / "src-tauri" / "binaries"


def host():
    rust = subprocess.check_output(["rustc", "-vV"], text=True)
    return next(
        line.split(": ")[1] for line in rust.splitlines() if line.startswith("host: ")
    )


def binary():
    suffix = ".exe" if os.name == "nt" else ""
    return BINS / f"pit-wall-engine-{host()}{suffix}"


if __name__ == "__main__":
    BUILD.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--onefile",
            "--name",
            binary().stem,
            "--distpath",
            str(BINS),
            "--workpath",
            str(BUILD / "work"),
            "--specpath",
            str(BUILD),
            "--paths",
            str(ROOT / "engine" / "src"),
            "--collect-submodules",
            "f1engine",
            "--collect-data",
            "fastf1",
            "--hidden-import",
            "pyarrow.parquet",
            "--hidden-import",
            "uvicorn.lifespan.on",
            "--hidden-import",
            "uvicorn.protocols.http.h11_impl",
            "--exclude-module",
            "tkinter",
            "--exclude-module",
            "matplotlib",
            "--exclude-module",
            "pytest",
            str(ROOT / "desktop" / "engine.py"),
        ],
        check=True,
        cwd=ROOT,
    )
