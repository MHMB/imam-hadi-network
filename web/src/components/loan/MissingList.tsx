/** Why a button is off: what is still missing, in words. */
export function MissingList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
    >
      <p className="font-medium">{title}</p>
      <ul className="list-inside list-disc">
        {items.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  );
}
