export function Placeholder({
  title,
  note,
}: {
  readonly title: string;
  readonly note: string;
}): React.ReactNode {
  return (
    <section>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-slate-400">{note}</p>
    </section>
  );
}
