# Pit Wall

A local Formula 1 telemetry workbench for comparing drivers, cars and circuits. It opens the most recent prepared session and keeps older weekends available offline.

## Desktop app

[Download the latest release](https://github.com/ChiragBangera/pit-wall/releases/latest). No Python, Node, Git or terminal is needed to run the installed app.

| Platform | Download | First launch |
|---|---|---|
| macOS 14+ on Apple Silicon | [Apple Silicon ZIP](https://github.com/ChiragBangera/pit-wall/releases/latest/download/Pit-Wall-macOS-Apple-Silicon.zip) | Unzip and move Pit Wall into Applications |
| macOS 14+ on Intel | [Intel ZIP](https://github.com/ChiragBangera/pit-wall/releases/latest/download/Pit-Wall-macOS-Intel.zip) | Unzip and move Pit Wall into Applications |
| Windows x64 | [Windows installer](https://github.com/ChiragBangera/pit-wall/releases/latest/download/Pit-Wall-Windows-x64.exe) | Run the installer for your user account |
| Linux x64 | [AppImage](https://github.com/ChiragBangera/pit-wall/releases/latest/download/Pit-Wall-Linux-x64.AppImage) | Save in a writable folder and allow execution in file properties |

Updates are signed with the project's updater key. The installers do not carry an Apple Developer ID or a Windows publisher certificate. Your OS may warn or block first launch. Check that you obtained the installer from this repository.

Pit Wall checks GitHub at launch and every six hours. It downloads a newer release in the background and installs the verified update on quit. **Restart to update** applies it sooner. The archive menu also offers **Check for updates**. If you are offline, cached sessions still work. The app keeps your data outside its installation directory.

## Run the browser version from source

Double-click **Pit Wall.command**. The launcher opens [Pit Wall](http://127.0.0.1:8742) in your browser and reuses the running server if one is already open. Leave its Terminal window open while you work. Control C stops the server. Downloads resume on the next launch.

For a fresh checkout, install [Node.js](https://nodejs.org/) 22 or newer and [uv](https://docs.astral.sh/uv/). The launcher checks for missing dependencies and builds the interface when needed. The equivalent terminal commands are

```sh
npm run setup
npm run build
npm start
```

## Start with a question

| Question | Where to look |
|---|---|
| Who is quickest through a specific turn? | **Circuit** → **Drivers by turn**. Choose a marker, then fastest verified laps or clean-lap medians. Sort by turn time, brake distance, minimum speed, throttle, acceleration or exit speed. Select a driver to open the comparison. |
| Where did the lap time change? | **Telemetry** opens two drivers’ fastest verified laps. Choose either driver, session or lap independently. Select a turn on the map or in the table. Read the entry and exit gains next to the pedal traces. |
| Did the improvement carry across both cars? | **Development** compares both teammates with the field best in each session. Match compound and green flags, open a pair from its gap, then follow **Season trend** for the longer view. |
| Does a car gain in fast bends or on straights? | **Cars** splits the gap by section type and compares acceleration at similar speeds. **Circuit** maps typical speed, gear, braking and throttle. |
| Was race pace repeatable? | **Race** covers pace, stints, traffic, pit stops and tyre wear. **Debrief** links results to supporting charts. **Season** tracks points, qualifying and race pace. |

Drag over the traces to zoom. Double-click or press Escape to reset. Arrow keys move the distance cursor by 5 m, Shift by 50 m. The channel chooser adds gear and RPM. CSV export always includes the full lap. Command K opens search.

## Automatic archive

- While the local engine runs, it checks calendars at startup and every six hours. Published calendars appear in the year selector, including the next season. During the winter break the home page continues to open the last available session.
- The queue normally starts 30 minutes after a scheduled finish. Historical telemetry can take several minutes per session. Newer sessions take priority. Choose **Load next** on an older weekend to move it up the queue.
- If a feed is late, the engine retries after 30 minutes. The header shows progress and failures. Standings refresh after a race download and every three hours, subject to the results cache.
- When a completed practice session contains only pit laps or untimed laps, its page explains the gap. Pit Wall checks the archive daily for corrected times.
- OpenF1 supplies historical timing and telemetry. FastF1 supplies circuit details and a fallback when available. Jolpica supplies championship results. The app has no live connection to the cars. First use and new sessions require internet access.
- Timing and telemetry have separate quality checks. A timing table can remain usable when the recorded speed or pedal values are frozen. Missing channels and coverage limits are shown in the interface.

The distinction between the drivers and the machinery needs interpretation. Similar gains by both teammates can suggest a change worth investigating. Fuel, wind, traffic, tyre age, energy use and setup can all change the result. Public data alone cannot establish which component caused a gain.

## Desktop development and releases

With Rust stable, Node, uv and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/) installed, run `npm run setup` then `npm run desktop:build` on the target machine. Find the native package in `src-tauri/target/release/bundle`. The sidecar test is `npm run desktop:smoke`.

A push to `main` runs the [release workflow](.github/workflows/release.yml). It assigns a new patch version from the run number, builds the native Python engine and Tauri shell on each runner, tests them and signs the update packages. The publish job checks the full set, uploads to a draft release and publishes the installers and `latest.json` together. Keep the signing secret in Actions and retain a secure backup of the original private key. Only the public verification key belongs in source control. Avoid changing the base version to a lower number.

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Local API on 8742 and Vite on 5273 with reload |
| `npm test` | Offline engine and web tests |
| `npm run lint` | Ruff and ESLint |
| `npm run build` | Type-check and bundle the interface |
| `npm run verify -- 15 Q --year 2026` | Run the telemetry checks on a particular session |
| `npm run sync -- 15 --sessions Q,R --year 2026` | Manually refresh particular sessions if needed |
| `npm run derive -- 15 --year 2026` | Rebuild shared windows from local samples |
| `npm run season -- --year 2026` | Rebuild the championship summary |

Set `F1_AUTO_SYNC=0` to work entirely from disk. `F1_DATA_DIR` changes the cache location, `F1_PORT` changes the local API port and `PORT` changes the development web port. The default data folder is ignored by Git. Keep the service on localhost.

See [metrics and validation](docs/metrics.md), [architecture](docs/architecture.md) and [interface conventions](docs/design.md). Pit Wall is an independent personal project. Formula 1, team and driver names belong to their respective owners.
