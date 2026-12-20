import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { ScheduleEvent, SessionCode } from "@/lib/types";

interface Command {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  events: ScheduleEvent[];
  year: number;
  round: number;
  session: SessionCode;
  lens: string;
  lenses: { to: string; label: string }[];
  onToggleTheme: () => void;
}

/** Jump anywhere from the keyboard: a view for this session, another event or session, or the theme. */
export function CommandPalette({
  open,
  onClose,
  events,
  year,
  round,
  session,
  lens,
  lenses,
  onToggleTheme,
}: Props) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const commands = useMemo<Command[]>(() => {
    const here = events.find((e) => e.round === round);
    const out: Command[] = lenses.map((l) => ({
      id: `lens-${l.to}`,
      label: l.label,
      hint: `${here?.name ?? `Round ${round}`}, ${session}`,
      run: () => navigate(`/${year}/${round}/${session}/${l.to}`),
    }));
    for (const e of [...events].reverse()) {
      for (const s of e.sessions) {
        const target =
          ["debrief", "season"].includes(lens) || (lens === "race" && !["R", "S"].includes(s.code))
            ? "duel"
            : lens;
        out.push({
          id: `go-${e.round}-${s.code}`,
          label: `${e.name}, ${s.name}`,
          hint: `Round ${e.round} · ${e.available.includes(s.code) ? (lenses.find((l) => l.to === target)?.label ?? "Telemetry") : e.date}`,
          run: () => navigate(`/${year}/${e.round}/${s.code}/${target}`),
        });
      }
    }
    out.push({ id: "theme", label: "Change theme", hint: "Light, dark or follow the system", run: onToggleTheme });
    return out;
  }, [events, lenses, lens, navigate, onToggleTheme, round, session, year]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return commands.slice(0, 40);
    return commands
      .filter((c) => words.every((w) => `${c.label} ${c.hint}`.toLowerCase().includes(w)))
      .slice(0, 40);
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => input.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [open]);

  if (!open) return null;
  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    setQuery("");
    setActive(0);
    command.run();
  };
  const current = Math.min(active, Math.max(shown.length - 1, 0));

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[14vh]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Jump to"
        className="w-full max-w-[560px] overflow-hidden rounded-lg border border-rule-strong bg-sheet"
        style={{ boxShadow: "var(--shadow-float)" }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          ref={input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, shown.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(shown[current]);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={shown[current] ? `palette-${shown[current].id}` : undefined}
          placeholder="Type to jump: a view, a race, a session"
          className="h-12 w-full border-b border-rule bg-transparent px-4 text-[15px] outline-none placeholder:text-ink-3"
        />
        <ul id="palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {shown.length === 0 ? <li className="px-4 py-3 text-[13px] text-ink-2">Nothing matches.</li> : null}
          {shown.map((c, i) => (
            <li
              key={c.id}
              id={`palette-${c.id}`}
              role="option"
              aria-selected={i === current}
              onMouseEnter={() => setActive(i)}
              onClick={() => run(c)}
              className={`flex cursor-pointer items-baseline justify-between gap-4 px-4 py-2 text-[14px] ${i === current ? "bg-ink text-on-ink" : ""}`}
            >
              <span>{c.label}</span>
              <span className={`text-[12px] ${i === current ? "opacity-70" : "text-ink-3"}`}>{c.hint}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
