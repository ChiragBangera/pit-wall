// The same entry point is used for local builds and signed releases on native runners.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const target = { darwin: "app", linux: "appimage", win32: "nsis" }[process.platform];
const version = process.env.RELEASE_VERSION;
const signed = Boolean(version);
if (!target) throw new Error("Unsupported build host");
if (signed && (!/^\d+\.\d+\.\d+$/.test(version) || !process.env.TAURI_SIGNING_PRIVATE_KEY))
  throw new Error("A release needs a valid version and signing key");
const config = { version, bundle: { createUpdaterArtifacts: signed } };
execFileSync(
  process.execPath,
  [
    "node_modules/@tauri-apps/cli/tauri.js",
    "build",
    "--ci",
    "--bundles",
    target,
    "--config",
    JSON.stringify(config),
  ],
  { stdio: "inherit" },
);
if (!signed) process.exit(0);
const name = {
  "darwin-arm64": "Pit-Wall-macOS-Apple-Silicon",
  "darwin-x64": "Pit-Wall-macOS-Intel",
  "win32-x64": "Pit-Wall-Windows-x64",
  "linux-x64": "Pit-Wall-Linux-x64",
}[`${process.platform}-${process.arch}`];
if (!name) throw new Error("No release asset for this CPU");
const dir = join("src-tauri", "target", "release", "bundle", target === "app" ? "macos" : target);
const out = "desktop/dist";
mkdirSync(out, { recursive: true });
const extension = { app: ".app.tar.gz", nsis: ".exe", appimage: ".AppImage" }[target];
const matches = readdirSync(dir).filter((f) => f.endsWith(extension));
if (matches.length !== 1) throw new Error(`Expected one updater in ${dir}, found ${matches.length}`);
const updater = join(dir, matches[0]);
const asset = join(out, name + extension);
const signature = readFileSync(updater + ".sig", "utf8").trim();
if (!Buffer.from(signature, "base64").toString().includes(version))
  throw new Error("Update signature does not include the release version");
copyFileSync(updater, asset);
copyFileSync(updater + ".sig", asset + ".sig");
if (target === "app") {
  execFileSync("ditto", ["-c", "-k", "--keepParent", join(dir, "Pit Wall.app"), join(out, name + ".zip")]);
}
