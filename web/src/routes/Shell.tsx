import { useQuery } from "@tanstack/react-query";
import { Suspense, useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate, useParams } from "react-router";
import { CommandPalette } from "@/components/CommandPalette";
import { Loading } from "@/components/Status";
import { scheduleQuery } from "@/lib/api";
import { cycleTheme, usePreference } from "@/lib/theme";
import type { SessionCode } from "@/lib/types";
import { YEAR } from "@/lib/year";

const LENSES = [
  { to: "debrief", label: "Debrief" },
  { to: "race", label: "Race story" },
  { to: "cars", label: "Cars" },
  { to: "duel", label: "Compare laps" },
  { to: "track", label: "Track" },
  { to: "season", label: "Season" },
];

const TAB_LABEL: Record<SessionCode, string> = { FP1: "FP1", FP2: "FP2", FP3: "FP3", SQ: "Sprint quali", S: "Sprint", Q: "Qualifying", R: "Race" };

const selectClass = "h-9 rounded-md border border-rule-strong bg-sheet px-2 text-[13px] hover:border-ink-3";

export function Shell() {
  const params = useParams();
  const navigate = useNavigate();
  const schedule = useQuery(scheduleQuery(YEAR));
  const round = Number(params.round);
  const session = params.session as SessionCode | undefined;
  const lens = location.pathname.split("/")[4] ?? "duel";
  const preference = usePreference();
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const events = (schedule.data?.events ?? []).filter((e) => e.available.length > 0);
  const event = events.find((e) => e.round === round);
  const go = (nextRound: number, code: SessionCode) => navigate(`/${YEAR}/${nextRound}/${code}/${lens}`);
  // The race story and the debrief are about the race (or sprint); every other view follows the session tab.
  const raceCode = (["R", "S"] as SessionCode[]).find((c) => event?.available.includes(c));
  const targetSession = (to: string) => (to === "race" || to === "debrief" ? (raceCode ?? session) : session);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[176px_1fr]">
      <nav aria-label="Views" className="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-rule px-4 py-2 lg:block lg:border-b-0 lg:border-r lg:px-3 lg:py-5">
        <div className="condensed mr-4 px-2 text-[22px] font-bold lg:mb-6 lg:mr-0">Pit Wall</div>
        {LENSES.map((item) => (
          <NavLink
            key={item.to}
            to={`/${YEAR}/${params.round}/${targetSession(item.to)}/${item.to}`}
            className={({ isActive }) => `block rounded-md px-2 py-1.5 text-[14px] ${isActive ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0">
        <header className="flex flex-wrap items-center gap-3 border-b border-rule px-4 py-3 lg:px-8">
          <label className="sr-only" htmlFor="event">Event</label>
          <select id="event" className={selectClass} value={event ? round : ""} onChange={(e) => {
            const next = events.find((ev) => ev.round === Number(e.target.value));
            if (next) go(next.round, (next.available.includes("Q") ? "Q" : next.available[0]) as SessionCode);
          }}>
            {events.map((e) => (
              <option key={e.round} value={e.round}>{`R${e.round} ${e.name}`}</option>
            ))}
          </select>
          <div role="tablist" aria-label="Session" className="flex gap-1">
            {(event?.sessions ?? []).filter((s) => event?.available.includes(s.code)).map((s) => (
              <button
                key={s.code}
                role="tab"
                type="button"
                aria-selected={s.code === session}
                onClick={() => go(round, s.code)}
                className={`h-9 whitespace-nowrap rounded-md px-3 text-[13px] ${s.code === session ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {TAB_LABEL[s.code] ?? s.name}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setPaletteOpen(true)} className="h-9 rounded-md border border-rule-strong px-3 text-[13px] text-ink-2 hover:text-ink" aria-label="Jump to a view, race or session (Command K)">
              Jump to <span className="ml-1 text-ink-3">⌘K</span>
            </button>
            <button type="button" onClick={cycleTheme} className="h-9 rounded-md border border-rule-strong px-3 text-[13px] text-ink-2 hover:text-ink" aria-label={`Theme: ${preference}. Change theme`}>
              {preference === "system" ? "Auto theme" : preference === "light" ? "Light" : "Dark"}
            </button>
          </div>
        </header>
        <main className="px-4 py-6 lg:px-8">
          <Suspense fallback={<Loading what="view" />}>
            <Outlet />
          </Suspense>
        </main>
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          events={events}
          year={YEAR}
          round={round}
          session={session ?? "R"}
          lens={lens}
          lenses={LENSES}
          onToggleTheme={cycleTheme}
        />
      </div>
    </div>
  );
}
