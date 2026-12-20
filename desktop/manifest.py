"""Only advertise a release containing the complete set of signed updates."""

import base64
import hashlib
import json
import os
from datetime import UTC, datetime
from pathlib import Path

ASSETS = {
    "darwin-aarch64": "Pit-Wall-macOS-Apple-Silicon.app.tar.gz",
    "darwin-x86_64": "Pit-Wall-macOS-Intel.app.tar.gz",
    "windows-x86_64": "Pit-Wall-Windows-x64.exe",
    "linux-x86_64": "Pit-Wall-Linux-x64.AppImage",
}


def manifest(directory, version):
    base = f"https://github.com/ChiragBangera/pit-wall/releases/download/v{version}"
    platforms = {}
    for target, name in ASSETS.items():
        sig = (directory / (name + ".sig")).read_text().strip()
        if (
            not (directory / name).stat().st_size
            or version not in base64.b64decode(sig).decode()
        ):
            raise ValueError(f"Incomplete update for {target}")
        if (
            target.startswith("darwin")
            and not (directory / name.replace(".app.tar.gz", ".zip")).stat().st_size
        ):
            raise ValueError(f"Missing Mac installer for {target}")
        platforms[target] = {"signature": sig, "url": f"{base}/{name}"}
    return {
        "version": version,
        "pub_date": datetime.now(UTC).isoformat(timespec="seconds"),
        "platforms": platforms,
    }


if __name__ == "__main__":
    directory = Path("desktop/dist")
    data = manifest(directory, os.environ["RELEASE_VERSION"])
    (directory / "latest.json").write_text(json.dumps(data, indent=2))
    hashes = []
    for path in sorted(directory.iterdir()):
        if path.name != "SHA256SUMS":
            with path.open("rb") as f:
                hashes.append(
                    f"{hashlib.file_digest(f, 'sha256').hexdigest()}  {path.name}\n"
                )
    (directory / "SHA256SUMS").write_text("".join(hashes))
