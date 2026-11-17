# Pit Wall — design

**Subject.** A personal workbench for one person to read F1 telemetry, strategy and track behaviour. Primary job: *compare and explain* — pick two laps, cars or stints, see where and why one is faster, and trust the number.

## Plan

**Colour.** Chrome is monochrome; chroma is reserved for data (team, tyre compound, who-gained-time). Colour follows the entity, never its rank.

| token | light | dark | role |
|---|---|---|---|
| `paper` | `#E9EDF1` | `#0F161D` | app ground |
| `sheet` | `#F7F9FA` | `#16202A` | plotting surfaces |
| `ink` | `#16212C` | `#E7EDF3` | text, selection fill |
| `ink-2` | `#44525F` | `#A6B2BF` | secondary text |
| `ink-3` | `#5A6876` | `#8694A3` | hints, axis text (all text tokens are at least 4.5:1 on both grounds) |
| `rule` | `#D0D8DF` | `#26323E` | hairlines that carry meaning (axes, row separators) |

Team colours are read from the session (FastF1 `TeamColor`); a light or dark outline is added when a team colour would vanish on the ground (white and yellow teams). Teammates share the team colour and differ in line style and lightness. Tyre compounds: soft red, medium yellow, hard white (outlined), intermediate green, wet blue — always paired with a letter, never colour alone. Status colours (good/warn/bad) are reserved for data-quality and always carry an icon and a word.

**Type.** One family, Archivo (variable, `wdth` 62–125, `tnum`). Condensed widths (≈75) for page titles and large figures; normal width for UI and tables. Every number uses tabular figures so timing columns align. Scale: 12 chart axes and dense tables / 13 UI / 15 body / 18 section / 26 page title / 40 hero figure. No text under 12 px. No ALL-CAPS labels.

**Layout.** Left rail for the six lenses (debrief, race story, cars, compare laps, track, season), a context bar (event, session) whose state lives in the URL, and unframed content regions on the paper ground. Telemetry panels share one x-axis and one cursor. Radius: 0 on plots, 6 px on controls; no shadows except floating layers; no gradients.

```
┌ Pit Wall │ Azerbaijan GP / Qualifying ▾                         ⌘K ┐
├─────────┬──────────────────────────────────────────────────────────┤
│ Debrief │ ● RUS Q3 L25 1:42.526  vs  ● LEC Q3 L12 1:43.363   +0.837 │
│ Race    ├──────────────────────────────────────────┬───────────────┤
│ Cars    │ speed                                     │  track map    │
│ Compare │ time delta  (filled in the leader's colour)│  gain by 100 m│
│ Track   │ throttle · brake · gear                   │               │
│ Season  │ distance m, corner bands T1…Tn            │  how           │
│         ├──────────────────────────────────────────┴───────────────┤
└─────────┴── corner table ────────────────────────────────────────────┘
```

**Principles.** The picture answers first, prose second. One cursor: hover anywhere and every panel and the map show the same point on the lap. Every claim shows its evidence and its uncertainty (tie bands, "inferred", lap-quality badge). Calm everywhere except the telemetry stack, which is the one memorable object: the time-delta ribbon filled in whoever is ahead.

## Review against the brief (what changed from the first draft)

- First draft had a single bright accent for selection → removed: selection is an inverted ink fill, so the only chroma on screen is data.
- First draft used a monospace face for timing values → replaced by tabular figures in the same family (mono labels are template chrome).
- First draft had eyebrow labels above every panel → removed; panel titles are plain sentence-case headings with units.
- Cards of identical weight would read as the SaaS kit → panels are regions on the ground, separated by space; only plots get a surface.

## Chart rules (from the `dataviz` method)

Lines 2 px, markers ≥ 8 px, fills at 18–24 % opacity; legend always present for ≥ 2 series plus direct end labels; series names (end labels, tooltips, keys) are written in ink beside a dot or line in the series colour, never in the colour itself (most team colours are below 3:1 as text on the chart surface), and end labels sit on their own layer so names of lines that finish close together are spread apart; one axis per chart (never dual); recessive grid; hover crosshair on every line chart; a table view for each chart (planned); palettes are checked with the dataviz validator against both grounds.
