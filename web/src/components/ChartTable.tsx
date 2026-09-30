/** The numbers behind a chart, for reading, copying and screen readers. */
export function ChartTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number | null)[][] }) {
  return (
    <details className="mt-2 text-[13px]">
      <summary className="cursor-pointer text-ink-2 hover:text-ink">View as a table</summary>
      <div className="mt-2 max-h-[340px] overflow-auto border border-rule">
        <table className="w-full border-collapse">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-paper">
            <tr className="text-left text-ink-2">
              {head.map((h) => (
                <th key={h} scope="col" className="px-3 py-1.5 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-rule">
                {row.map((cell, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="px-3 py-1 text-left font-normal">{cell ?? "–"}</th>
                  ) : (
                    <td key={j} className="px-3 py-1">{cell ?? "–"}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
