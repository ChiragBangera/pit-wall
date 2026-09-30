import { onGround, type Theme } from "@/lib/colors";

interface Chip {
  abbr: string;
  color: string | null;
  team: string;
}

/** Toggle buttons for picking drivers; colour dot = team. Keyboard and screen-reader friendly. */
export function DriverChips({ drivers, selected, onToggle, theme, label }: { drivers: Chip[]; selected: string[]; onToggle: (abbr: string) => void; theme: Theme; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {drivers.map((d) => {
        const on = selected.includes(d.abbr);
        return (
          <button
            key={d.abbr}
            type="button"
            aria-pressed={on}
            title={d.team}
            onClick={() => onToggle(d.abbr)}
            className={`flex h-8 items-center gap-1.5 rounded-md border px-2 text-[13px] ${on ? "border-ink bg-ink text-on-ink" : "border-rule-strong text-ink-2 hover:text-ink"}`}
          >
            <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: onGround(d.color, theme), outline: on ? "1.5px solid var(--on-ink)" : "none" }} />
            {d.abbr}
          </button>
        );
      })}
    </div>
  );
}
