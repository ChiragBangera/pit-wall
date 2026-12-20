"""Single local writer. Calendar, standings and telemetry jobs run outside the API process."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime, timedelta

from f1engine import config, fileio
from f1engine.derive import artifacts

log = logging.getLogger(__name__)
Job = tuple[int, int, str]
RETRY = timedelta(minutes=30)


def as_utc(value: str) -> datetime:
    stamp = datetime.fromisoformat(value)
    return stamp.astimezone(UTC) if stamp.tzinfo else stamp.replace(tzinfo=UTC)


def available_at(session: dict) -> datetime:
    if session.get("end"):
        return as_utc(session["end"]) + timedelta(minutes=30)
    return as_utc(session["start"]) + timedelta(hours=4 if session["code"] == "R" else 2)


def schedule(year: int) -> list[dict]:
    path = config.DERIVED_DIR / str(year) / "schedule.json"
    if not path.exists():
        return []
    events = json.loads(path.read_text())
    for event in events:
        event["available"] = []
        for item in event["sessions"]:
            code = item["code"]
            folder = artifacts.session_dir(year, event["round"], code)
            files = [
                "meta.json",
                "laps.parquet",
                "samples.parquet",
                "corners.parquet",
                "lapstats.parquet",
                "../circuit.json",
            ]
            if not (folder / "lapstats.parquet").is_file():
                meta = artifacts.read_meta(year, event["round"], code)
                if meta and meta.get("timing_only"):
                    files = ["meta.json", "laps.parquet", "samples.parquet"]
            if code in ("R", "S"):
                files.append("race.json")
            if all((folder / name).is_file() for name in files):
                event["available"].append(code)
            elif item.get("key") and code.startswith("FP"):
                marker = config.RAW_DIR / "openf1" / str(item["key"]) / "no-flying-laps.json"
                with suppress(FileNotFoundError, ValueError, KeyError):
                    item["no_laps_retry_at"] = as_utc(json.loads(marker.read_text())["retry_at"]).isoformat()
            item["available_at"] = available_at(item).isoformat()
    return events


def discover(now: datetime) -> tuple[list[int], list[Job], Job | None]:
    years = sorted(
        [int(p.parent.name) for p in config.DERIVED_DIR.glob("[0-9][0-9][0-9][0-9]/schedule.json")],
        reverse=True,
    )
    ready, waiting = [], []
    for year in years:
        for event in schedule(year):
            for s in event["sessions"]:
                job = (year, event["round"], s["code"])
                if s["code"] in event["available"]:
                    ready.append((as_utc(s["start"]), job))
                elif year >= now.year - 1 and as_utc(s.get("no_laps_retry_at", s["available_at"])) <= now:
                    waiting.append((as_utc(s["start"]), job))
    return years, [job for _, job in sorted(waiting, reverse=True)], max(ready)[1] if ready else None


class Refresher:
    def __init__(self):
        self.active: Job | None = None
        self.priority: Job | None = None
        self.retry: dict[Job, datetime] = {}
        self.checked: dict[Job, datetime] = {}
        self.enabled = os.environ.get("F1_AUTO_SYNC", "1") != "0"

    def prioritize(self, job: Job):
        if job in discover(datetime.now(UTC))[1]:
            self.priority = job

    def status(self):
        years, pending, latest = discover(datetime.now(UTC))
        return dict(
            years=years,
            latest=latest,
            pending=len(pending),
            active=self.active,
            enabled=self.enabled,
            failed=[j for j in self.retry if not j[1] or j in pending],
        )

    async def run(self, job: Job):
        self.active = job
        args = ["--job"] if getattr(sys, "frozen", False) else ["-m", "f1engine.refresh"]
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            *args,
            *map(str, job),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL if getattr(sys, "frozen", False) else None,
            creationflags=0x08000000 if os.name == "nt" else 0,
        )
        try:
            return await asyncio.wait_for(proc.wait(), timeout=1200) == 0
        except TimeoutError:
            log.warning("Timed out updating %s", job)
            return False
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
            self.active = None

    def next_job(self, now: datetime) -> Job | None:
        years, pending, latest = discover(now)

        def due(job: Job, interval: timedelta):
            return now >= self.retry.get(job, now) and (
                job not in self.checked or now - self.checked[job] >= interval
            )

        for year in (now.year, now.year + 1, now.year - 1):
            if year < now.year and (latest or any(j[0] == now.year for j in pending)) and year not in years:
                continue
            job = (year, 0, "calendar")
            if due(job, timedelta(hours=6)):
                return job
        if self.priority in pending:
            job, self.priority = self.priority, None
            return job
        for year in years:
            if year > now.year or year < now.year - 1:
                continue
            job = (year, 0, "standings")
            if due(job, timedelta(hours=3)) and (latest or not pending):
                return job
        return next((j for j in pending if now >= self.retry.get(j, now)), None)

    async def loop(self):
        while True:
            try:
                job = self.next_job(datetime.now(UTC))
                if job:
                    ok = await self.run(job)
                    now = datetime.now(UTC)
                    if ok:
                        self.retry.pop(job, None)
                        self.checked[job] = now
                        if job[2] == "R":
                            self.checked.pop((job[0], 0, "standings"), None)
                    else:
                        self.retry[job] = now + RETRY
                    await asyncio.sleep(2)
                    continue
            except Exception:
                log.exception("Archive update interrupted")
            await asyncio.sleep(60)


worker = Refresher()


@asynccontextmanager
async def lifespan(app):
    if not worker.enabled:
        yield
        return
    task = asyncio.create_task(worker.loop())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


def execute(year: int, number: int, code: str) -> int:
    from f1engine import cli

    if code == "calendar":
        return 0 if cli.write_schedule(year) or year > datetime.now(UTC).year else 1
    if code == "standings":
        return cli.cmd_season(argparse.Namespace(year=year))
    result = cli.cmd_sync(argparse.Namespace(year=year, round=number, sessions=code, scheduled=True))
    ready = any(e["round"] == number and code in e["available"] for e in schedule(year))
    return result or int(not ready)


if __name__ == "__main__":
    with fileio.writer_lock(config.DATA_DIR):
        sys.exit(execute(int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]))
