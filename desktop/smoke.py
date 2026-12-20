"""Check a packaged engine in an empty user directory without calling a provider."""

import json
import os
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from build_engine import ROOT, binary


def main():
    executable = Path(os.environ["PIT_WALL_ENGINE"]) if "PIT_WALL_ENGINE" in os.environ else binary()
    with tempfile.TemporaryDirectory(prefix="Pit Wall ") as temp:
        env = dict(os.environ, F1_AUTO_SYNC="0", F1_DATA_DIR=temp)
        for key in ("PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV"):
            env.pop(key, None)
        sample = ROOT / "engine/tests/fixtures/baku_q_laps.parquet"
        folder = Path(temp) / "derived/2026/R15/Q"
        folder.mkdir(parents=True)
        (folder / "laps.parquet").write_bytes(sample.read_bytes())
        result = subprocess.run(
            [executable, "--job", "2026", "0", "standings"],
            env=env,
            cwd=temp,
            timeout=120,
            check=True,
        )
        assert result.returncode == 0 and (folder.parents[1] / "season.json").is_file()
        with subprocess.Popen(
            [executable, "--serve"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env=env,
            cwd=temp,
            text=True,
        ) as child:
            try:
                hello = json.loads(child.stdout.readline())
                base = f"http://127.0.0.1:{hello['port']}/api/"
                try:
                    urllib.request.urlopen(base + "health", timeout=10)
                except urllib.error.HTTPError as exc:
                    assert exc.code == 403
                else:
                    raise AssertionError("Unauthenticated request succeeded")

                def get(endpoint):
                    request = urllib.request.Request(
                        base + endpoint, headers={"x-pit-wall": hello["token"]}
                    )
                    with urllib.request.urlopen(request, timeout=30) as response:
                        return json.load(response)

                assert get("health")["ok"]
                assert get("archive")["latest"] is None
                assert get("sessions/2026/15/Q/laps")["count"] > 0
                child.stdin.close()
                assert child.wait(timeout=30) == 0
            finally:
                if child.poll() is None:
                    child.kill()
    print("Bundled engine passed worker, private API, Parquet and shutdown checks")


if __name__ == "__main__":
    main()
