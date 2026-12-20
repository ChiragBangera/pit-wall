import { desktop, engineRequest } from "@/lib/desktop";
import { AppUpdates } from "@/components/AppUpdates";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ChartNoAxesCombined,
  ChevronDown,
  CloudCheck,
  Flag,
  Gauge,
  LoaderCircle,
  Map as MapIcon,
  Monitor,
  Moon,
  NotebookText,
  Search,
  Sun,
  Trophy,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { CommandPalette } from "@/components/CommandPalette";
import { Loading, Problem } from "@/components/Status";
import { archiveQuery, scheduleQuery } from "@/lib/api";
import { cycleTheme, usePreference } from "@/lib/theme";
import type { Archive, ScheduleEvent, SessionCode } from "@/lib/types";

const LENSES = [
  { to: "duel", label: "Telemetry", icon: Activity },
  { to: "progress", label: "Development", icon: ChartNoAxesCombined },
  { to: "cars", label: "Cars", icon: Gauge },
  { to: "track", label: "Circuit", icon: MapIcon },
  { to: "race", label: "Race", icon: Flag },
  { to: "debrief", label: "Debrief", icon: NotebookText },
  { to: "season", label: "Season", icon: Trophy },
];
const TAB: Record<SessionCode, string> = {
  FP1: "FP1",
  FP2: "FP2",
  FP3: "FP3",
  SQ: "Sprint Q",
  S: "Sprint",
  Q: "Qualifying",
  R: "Race",
};

function ArchiveStatus({ data }: { data?: Archive }) {
  const active = data?.active;
  return (
    <details className="archive">
      <summary>
        {active ? <LoaderCircle size={15} className="animate-spin" /> : <CloudCheck size={16} />}
        <span>
          {active
            ? active[1]
              ? `Syncing R${active[1]} · ${active[2]}`
              : "Updating"
            : data?.enabled
              ? "Auto sync"
              : "Local only"}
        </span>
      </summary>
      <div className="flyout">
        <b>Session archive</b>
        <p>
          {data?.enabled
            ? "Completed sessions download automatically while the engine runs."
            : "Automatic downloads are disabled."}
        </p>
        <p>{data?.pending ?? 0} sessions pending</p>
        {data?.failed.length ? (
          <p className="text-warn">
            Retrying {data.failed.map(([y, r, s]) => `${y} ${r ? "R" + r : ""} ${s}`).join(", ")}
          </p>
        ) : null}
        {data?.latest && (
          <Link className="text-link" to="/">
            Open latest session →
          </Link>
        )}
        {desktop && <AppUpdates />}
      </div>
    </details>
  );
}

function Waiting({
  event,
  session,
  year,
  archive,
}: {
  event: ScheduleEvent;
  session: SessionCode;
  year: number;
  archive?: Archive;
}) {
  const item = event.sessions.find((s) => s.code === session);
  const path = [year, event.round, session].join("/");
  const [priority, setPriority] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = archive?.active?.join("/") === path;
  const { dataUpdatedAt } = useQuery(scheduleQuery(year));
  const future = item && Date.parse(item.available_at) > dataUpdatedAt;
  const noLaps = item?.no_laps_retry_at && Date.parse(item.no_laps_retry_at) > dataUpdatedAt;
  return (
    <section className="panel waiting">
      <h1>{item?.name ?? "Session unavailable"}</h1>
      {item ? (
        <>
          <p>
            {new Date(item.start.replace(" ", "T") + (item.start.includes("T") ? "" : "Z")).toLocaleString(
              undefined,
              { dateStyle: "long", timeStyle: "short" },
            )}
          </p>
          {noLaps ? (
            <p>
              The published session has no timed flying laps.
              {archive?.enabled && " Pit Wall checks daily for corrections."}
            </p>
          ) : (
            <p>
              {future
                ? "Telemetry loads automatically after the session ends and the archive is published."
                : active
                  ? "Downloading and checking lap times. This page will open automatically."
                  : !archive?.enabled
                    ? "This session is not cached. Automatic downloads are off."
                    : archive.failed.some((j) => j.join("/") === path)
                      ? "The archive was unavailable. A retry is scheduled."
                      : "Queued for automatic download. This page updates when the data is ready."}
            </p>
          )}
          {!noLaps && !future && !active && archive?.enabled ? (
            <button
              className="ctrl"
              disabled={priority}
              onClick={async () => {
                try {
                  const res = await engineRequest("/api/archive/" + path, { method: "POST" });
                  if (!res.ok) throw Error();
                  setPriority(true);
                  setFailed(false);
                } catch {
                  setFailed(true);
                }
              }}
            >
              {priority ? "Requested" : failed ? "Retry request" : "Load next"}
            </button>
          ) : null}
        </>
      ) : null}
      <Link className="text-link" to="/">
        Open latest session →
      </Link>
    </section>
  );
}

function Calendar({ year, events }: { year: number; events: ScheduleEvent[] }) {
  return (
    <section data-section className="development">
      <h1 className="text-xl">{year} calendar</h1>
      <p className="caption">
        Select a session to see its local start time. Standings appear after the first results are published.
      </p>
      <div className="calendar">
        {events.map((e) => (
          <div key={e.round}>
            <span>
              R{String(e.round).padStart(2, "0")} ·{" "}
              {new Date(e.date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
            </span>
            <b>{e.name}</b>
            <nav aria-label={e.name}>
              {e.sessions.map((s) => (
                <Link key={s.code} className="text-link" to={`/${year}/${e.round}/${s.code}/duel`}>
                  {TAB[s.code]}
                </Link>
              ))}
            </nav>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Shell() {
  const params = useParams(),
    navigate = useNavigate(),
    location = useLocation();
  const year = Number(params.year),
    round = Number(params.round),
    session = params.session as SessionCode;
  const lens = location.pathname.split("/")[4] ?? "duel";
  const { data: archive } = useQuery(archiveQuery);
  const schedule = useQuery(scheduleQuery(year));
  const preference = usePreference();
  const ThemeIcon = preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const events = schedule.data?.events ?? [];
  const event = events.find((e) => e.round === round);
  const ready = event?.available.join(",");
  const previous = useRef(new Map<string, string>());
  useEffect(() => {
    if (ready == null) return;
    const eventKey = [year, round].join("/");
    const prior = previous.current.get(eventKey);
    previous.current.set(eventKey, ready);
    if (prior == null || prior === ready) return;
    for (const key of ["duel", "track", "cars", "laps", "session", "race", "field"])
      void client.invalidateQueries({ queryKey: [key, year, round] });
  }, [ready, client, year, round]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const selectEvent = (e: ScheduleEvent, y: number) => {
    const code = e.available.includes(session) ? session : (e.available.at(-1) ?? e.sessions[0]?.code ?? "Q");
    navigate(`/${y}/${e.round}/${code}/${lens}${lens === "progress" ? location.search : ""}`);
  };
  const yearChange = async (y: number) => {
    const next = await client.fetchQuery(scheduleQuery(y));
    const target = next.events.findLast((e) => e.available.length) ?? next.events[0];
    if (target) selectEvent(target, y);
  };
  const race =
    session === "S" ? "S" : event?.available.includes("R") ? "R" : event?.available.includes("S") ? "S" : "R";
  const to = (view: string, code: SessionCode = session) =>
    `/${year}/${round}/${view === "race" ? race : view === "debrief" ? "R" : code}/${view}`;
  if (lens === "race" && session !== "R" && session !== "S") return <Navigate replace to={to("race")} />;
  const summary = lens === "debrief" || lens === "season";
  const known = LENSES.some((l) => l.to === lens);
  return (
    <>
      <header className="topline">
        <div className="limit topinner">
          <Link to="/" aria-label="Pit Wall home" className="wordmark">
            <img src="/favicon.svg" alt="" width="34" height="28" />
            PIT WALL
          </Link>
          <nav aria-label="Views" className="views">
            {LENSES.map(({ to: view, label, icon: Icon }) => (
              <NavLink key={view} to={to(view)} className={lens === view ? "current" : ""}>
                <Icon size={16} />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="tools">
            {desktop && <AppUpdates compact />}
            <ArchiveStatus data={archive} />
            <button
              className="icon"
              title="Jump to a session (⌘K)"
              aria-label="Jump to a view or session"
              onClick={() => setOpen(true)}
            >
              <Search size={18} />
            </button>
            <button
              className="icon"
              title={`Theme · ${preference}`}
              aria-label={`Change theme, now ${preference}`}
              onClick={cycleTheme}
            >
              <ThemeIcon size={17} />
            </button>
          </div>
        </div>
      </header>
      <div className="limit">
        {event ? (
          <div className="context">
            <div className="race-title">
              <label className="season-choice">
                {year}
                <ChevronDown size={13} />
                <select aria-label="Season" value={year} onChange={(e) => void yearChange(Number(e.target.value))}>
                  {(archive?.years ?? [year]).map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </label>
              <div>
                <label className="event-choice">
                  {event.name}
                  <ChevronDown size={18} />
                  <select
                    aria-label="Event"
                    value={round}
                    onChange={(e) => {
                      const target = events.find((v) => v.round === Number(e.target.value));
                      if (target) selectEvent(target, year);
                    }}
                  >
                    {events.map((ev) => (
                      <option
                        key={ev.round}
                        value={ev.round}
                      >{`R${ev.round}   ${ev.name}${ev.available.length ? "" : "  ·  " + ev.date}`}</option>
                    ))}
                  </select>
                </label>
                <div className="event-info">
                  Round {String(round).padStart(2, "0")} <span>·</span> {event.location} <span>·</span>{" "}
                  {new Date(event.date + "T12:00:00").toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </div>
              </div>
            </div>
            <nav className="session-bar" aria-label="Session">
              {event.sessions.map(({ code, name }) => (
                <Link
                  key={code}
                  className={session === code && !summary ? "selected" : ""}
                  aria-current={session === code && !summary ? "page" : undefined}
                  title={name + (event.available.includes(code) ? "" : " · Awaiting archive")}
                  to={`/${year}/${round}/${code}/${summary || (lens === "race" && !["R", "S"].includes(code)) ? "duel" : lens}${lens === "progress" ? location.search : ""}`}
                >
                  {TAB[code]}
                  {!event.available.includes(code) && <i />}
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
        <main className={lens === "duel" ? "" : "report"}>
          <Suspense fallback={<Loading what="view" />}>
            {schedule.isPending ? (
              <Loading what="calendar" />
            ) : !event || !event.sessions.some((s) => s.code === session) ? (
              <Problem title="Weekend unavailable">
                <Link to="/" className="text-link">
                  Open the latest archived session
                </Link>
              </Problem>
            ) : lens === "season" && !events.some((e) => e.available.length) ? (
              <Calendar year={year} events={events} />
            ) : known &&
              (!summary || (lens === "debrief" && !events.some((e) => e.available.length))) &&
              !event.available.includes(session) ? (
              <Waiting key={location.pathname} year={year} session={session} event={event} archive={archive} />
            ) : (
              <Outlet key={location.pathname} />
            )}
          </Suspense>
        </main>
      </div>
      <CommandPalette
        open={open}
        onClose={() => setOpen(false)}
        events={events}
        year={year}
        round={round}
        session={session}
        lens={lens}
        lenses={LENSES}
        onToggleTheme={cycleTheme}
      />
    </>
  );
}
