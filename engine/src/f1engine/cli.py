"""Command line entry point: f1engine verify | sync | serve | prune-cache."""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time

from f1engine import config, fileio

RACE_SESSIONS = ("R", "S")


def _quiet_fastf1() -> None:
    logging.getLogger("fastf1").setLevel(logging.WARNING)
    for name in ("req", "_api", "core", "logger", "ergast"):
        logging.getLogger(name).setLevel(logging.WARNING)


def cmd_verify(args: argparse.Namespace) -> int:
    from f1engine.derive import laps as laps_mod
    from f1engine.derive import reference
    from f1engine.ingest.loader import load_session

    _quiet_fastf1()
    t0 = time.time()
    session = load_session(args.year, args.round, args.session)
    loaded = time.time() - t0
    circuit, ref = reference.get_reference(session, rebuild=args.rebuild_reference)
    t1 = time.time()
    aligned = laps_mod.align_session(session, ref, circuit)
    report = laps_mod.quality_report(aligned)
    report["seconds"] = {"load": round(loaded, 1), "align": round(time.time() - t1, 1)}
    print(json.dumps(report, indent=2, default=float))
    return 0


def write_schedule(year: int) -> bool:
    """Persist the season calendar so the API can list events without FastF1."""
    from f1engine.derive import artifacts
    from f1engine.ingest import openf1
    from f1engine.ingest.loader import schedule

    path = config.DERIVED_DIR / str(year) / "schedule.json"
    try:
        events = openf1.calendar(year)
    except Exception as exc:
        logging.warning("OpenF1 calendar unavailable for %s (%s)", year, exc)
        events = []
    old = json.loads(path.read_text()) if path.exists() else []
    if events:
        # A temporary upstream omission must not relabel an already downloaded weekend.
        prepared = artifacts.available_sessions(year)
        for previous in old:
            number = previous["round"]
            if number not in prepared:
                continue
            new = next((e for e in events if e["round"] == number), None)
            if (
                not new
                or (previous.get("circuit_key") and new["circuit_key"] != previous["circuit_key"])
                or new["country"] != previous["country"]
                or not set(prepared[number]).issubset({s["code"] for s in new["sessions"]})
            ):
                logging.warning("Keeping %s calendar. R%s conflicts with cached sessions", year, number)
                return False
        fileio.write_json(path, events)
        return True
    if old:
        return False
    for _, e in schedule(year).iterrows():
        if int(e["RoundNumber"]) == 0:
            continue  # pre-season testing is handled separately
        sessions = []
        for i in range(1, 6):
            name, date = e[f"Session{i}"], e[f"Session{i}DateUtc"]
            code = next((c for c, n in artifacts.SESSION_NAMES.items() if n == name), None)
            if code and date is not None and str(date) != "NaT":
                sessions.append({"code": code, "name": name, "start": str(date)})
        events.append(
            {
                "round": int(e["RoundNumber"]),
                "name": e["EventName"],
                "location": e["Location"],
                "country": e["Country"],
                "date": str(e["EventDate"])[:10],
                "format": e["EventFormat"],
                "sessions": sessions,
            }
        )
    if events:
        fileio.write_json(path, events)
    return bool(events)


def cmd_sync(args: argparse.Namespace) -> int:
    from f1engine.derive import artifacts, reference
    from f1engine.derive import laps as laps_mod
    from f1engine.ingest.loader import load_session

    _quiet_fastf1()
    if not getattr(args, "scheduled", False):
        write_schedule(args.year)
    codes = args.sessions.split(",") if args.sessions else list(config.SESSION_CODES)
    failed: list[str] = []
    for code in codes:
        t0 = time.time()
        try:
            session = load_session(args.year, args.round, code)
        except Exception as exc:  # session not held this weekend, or data not published yet
            print(f"R{args.round:02d} {code}: skipped ({type(exc).__name__}: {str(exc)[:80]})", flush=True)
            if args.sessions:  # asked for by name, so not being able to load it is a failure
                failed.append(code)
            continue
        try:
            circuit, ref = reference.get_reference(session)
            aligned = laps_mod.align_session(session, ref, circuit)
            path, race_written = artifacts.write_session(session, aligned, args.year, args.round, code)
        except Exception as exc:  # one bad session (for example missing position data) must not stop the run
            print(
                f"R{args.round:02d} {code}: FAILED to derive ({type(exc).__name__}: {str(exc)[:100]})",
                flush=True,
            )
            failed.append(code)
            continue
        report = laps_mod.quality_report(aligned)
        print(
            f"R{args.round:02d} {code}: {report['laps_total']} laps, "
            f"{report['clean_good_or_ok_share']:.0%} of clean laps verified -> {path.name} "
            f"({time.time() - t0:.0f}s)",
            flush=True,
        )
        if not race_written:
            # The race and sprint pages are built from race.json; for other sessions it is extra detail.
            # A previous race.json, if any, is left as it was.
            print(
                f"R{args.round:02d} {code}: race analytics were not written (see the error above)", flush=True
            )
            if code in RACE_SESSIONS:
                failed.append(code)

    from f1engine.derive import round as round_mod

    if failed and len(failed) == len(codes) and not artifacts.available_sessions(args.year).get(args.round):
        return 1
    try:
        circuit = round_mod.build_round(args.year, args.round)
    except Exception as exc:
        print(
            f"R{args.round:02d} circuit windows FAILED ({type(exc).__name__}: {str(exc)[:100]})", flush=True
        )
        return 1
    if circuit:
        corners = sum(1 for w in circuit["windows"] if w["kind"] == "corner")
        print(
            f"R{args.round:02d} circuit: {corners} corner windows from {circuit['built_from_laps']} laps",
            flush=True,
        )
    if failed:
        print(f"R{args.round:02d}: {', '.join(failed)} did not finish (see above)", flush=True)
    return 1 if failed else 0


def cmd_derive(args: argparse.Namespace) -> int:
    """Rebuild corner windows and window metrics from already-prepared sessions (no downloads)."""
    from f1engine.derive import artifacts
    from f1engine.derive import round as round_mod

    rounds = [args.round] if args.round else sorted(artifacts.available_sessions(args.year))
    failed = []
    for number in rounds:
        try:
            circuit = round_mod.build_round(args.year, number)
        except Exception as exc:  # one weekend's problem must not stop the others being rebuilt
            print(f"R{number:02d}: FAILED ({type(exc).__name__}: {str(exc)[:100]})", flush=True)
            failed.append(number)
            continue
        if circuit:
            corners = sum(1 for w in circuit["windows"] if w["kind"] == "corner")
            print(f"R{number:02d}: {corners} corner windows from {circuit['built_from_laps']} laps")
        else:
            print(f"R{number:02d}: not enough verified laps yet")
    return 1 if failed else 0


def cmd_season(args: argparse.Namespace) -> int:
    """Rebuild the season summary (results, standings, qualifying gaps, race pace)."""
    from f1engine.derive import season as season_mod

    season = season_mod.build_season(args.year)
    done = sum(1 for r in season["rounds"] if r["done"])
    print(f"{args.year}: {done} of {len(season['rounds'])} rounds summarised")
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from f1engine.api import app as api

    if args.reload:
        uvicorn.run(
            "f1engine.api.app:app",
            host="127.0.0.1",
            port=args.port,
            reload=True,
            reload_dirs=[str(config.REPO_ROOT / "engine" / "src")],
        )
    else:
        api.mount_web(config.REPO_ROOT / "web" / "dist")
        uvicorn.run(api.app, host="127.0.0.1", port=args.port, log_level="info")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="f1engine")
    sub = parser.add_subparsers(dest="command", required=True)

    verify = sub.add_parser("verify", help="Align a session and print its data-quality report")
    verify.add_argument("--year", type=int, default=config.DEFAULT_YEAR)
    verify.add_argument("round", type=int)
    verify.add_argument("session", choices=config.SESSION_CODES)
    verify.add_argument("--rebuild-reference", action="store_true")
    verify.set_defaults(func=cmd_verify)

    sync = sub.add_parser("sync", help="Ingest and derive sessions into data/derived")
    sync.add_argument("--year", type=int, default=config.DEFAULT_YEAR)
    sync.add_argument("round", type=int)
    sync.add_argument("--sessions", help="Comma-separated codes, default all (FP1,FP2,FP3,SQ,S,Q,R)")
    sync.set_defaults(func=cmd_sync)

    derive = sub.add_parser("derive", help="Rebuild corner windows and metrics from prepared sessions")
    derive.add_argument("--year", type=int, default=config.DEFAULT_YEAR)
    derive.add_argument("round", type=int, nargs="?", help="Round number; default all prepared rounds")
    derive.set_defaults(func=cmd_derive)

    season = sub.add_parser("season", help="Rebuild the season summary from Jolpica and prepared sessions")
    season.add_argument("--year", type=int, default=config.DEFAULT_YEAR)
    season.set_defaults(func=cmd_season)

    serve = sub.add_parser("serve", help="Serve the API (and the built web app) on 127.0.0.1")
    serve.add_argument("--port", type=int, default=config.ENGINE_PORT)
    serve.add_argument("--reload", action="store_true", help="Restart on engine code changes (development)")
    serve.set_defaults(func=cmd_serve)

    args = parser.parse_args(argv)
    if args.command == "serve":
        return args.func(args)
    with fileio.writer_lock(config.DATA_DIR):
        return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
