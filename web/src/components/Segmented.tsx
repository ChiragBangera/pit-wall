interface Option<T> {
  value: T;
  label: string;
}

/** A row of mutually exclusive choices, such as which basis to compare on or how to colour a map. */
export function Segmented<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex rounded-md border border-rule-strong p-0.5 text-[13px] ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={`h-8 rounded px-3 ${on ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
