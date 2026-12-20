"""Entry point for the bundled local engine. The parent owns the private socket and lifetime."""

import asyncio
import json
import multiprocessing
import os
import secrets
import socket
import sys
import threading


def serve():
    import uvicorn
    from f1engine.api.app import app
    from fastapi import Request, Response

    token = secrets.token_urlsafe(32)

    @app.middleware("http")
    async def desktop_only(request: Request, call_next):
        if request.headers.get("x-pit-wall") != token:
            return Response(status_code=403)
        return await call_next(request)

    class DesktopServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if not self.started:
                return
            print(
                json.dumps({"port": listener.getsockname()[1], "token": token}),
                flush=True,
            )

            def watch_parent():
                # EOF covers both normal shutdown and an unexpected exit of the desktop shell.
                sys.stdin.buffer.read(1)
                self.should_exit = True

            threading.Thread(target=watch_parent, daemon=True).start()

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        cfg = uvicorn.Config(
            app,
            loop="asyncio",
            http="h11",
            ws="none",
            log_level="warning",
            access_log=False,
            timeout_graceful_shutdown=3,
        )
        asyncio.run(DesktopServer(cfg).serve(sockets=[listener]))


def main():
    multiprocessing.freeze_support()
    if not os.getenv("F1_DATA_DIR"):
        raise SystemExit("Missing local archive directory")
    if sys.argv[1:2] == ["--job"] and len(sys.argv) == 5:
        from f1engine import config, fileio, refresh

        with fileio.writer_lock(config.DATA_DIR):
            return refresh.execute(int(sys.argv[2]), int(sys.argv[3]), sys.argv[4])
    if sys.argv[1:] == ["--serve"]:
        serve()
        return 0
    raise SystemExit("Start the engine through Pit Wall")


if __name__ == "__main__":
    sys.exit(main())
