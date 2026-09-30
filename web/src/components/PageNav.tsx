/** Anchor links to the sections of a long page, kept in view so a long page stays navigable. */
export function PageNav({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="sticky top-0 z-10 -mx-4 mt-5 border-y border-rule bg-paper px-4 py-2 lg:-mx-8 lg:px-8">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
