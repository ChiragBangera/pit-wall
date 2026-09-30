import type { ReactNode } from "react";

/** A section title, with a short note under it and an optional control on the title's row. */
export function SectionHead({ title, note, action }: { title: string; note?: ReactNode; action?: ReactNode }) {
  const heading = <h2 className="text-[18px]">{title}</h2>;
  return (
    <>
      {action ? (
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          {heading}
          {action}
        </div>
      ) : (
        heading
      )}
      {note ? <p className="mt-1 mb-3 max-w-[80ch] text-[12px] text-ink-2">{note}</p> : null}
    </>
  );
}
