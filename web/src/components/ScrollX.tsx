import type { ReactNode } from "react";

/**
 * A wide table that scrolls sideways inside its own box. It is focusable and named so keyboard and
 * screen-reader users can scroll it (a scroll region nobody can focus is a WCAG failure).
 */
export function ScrollX({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={`overflow-x-auto ${className}`}>
      {children}
    </div>
  );
}
