import type { ReactNode } from "react";

/** Loading, empty and error states say what happened and what to do. */
export function Loading({ what }: { what: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-10 text-[13px] text-ink-2">
      <span aria-hidden className="size-2 animate-pulse rounded-full bg-ink" />
      {`Loading ${what}`}
    </div>
  );
}

export function Problem({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="alert" className="max-w-xl border-l-2 border-bad py-2 pl-4">
      <p className="text-[15px] font-semibold">{title}</p>
      {children ? <p className="mt-1 text-[13px] text-ink-2">{children}</p> : null}
    </div>
  );
}
