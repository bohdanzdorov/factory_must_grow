// One labelled value in a details grid. Use inside a <dl>.
export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[10.5px] tracking-wider text-ink-muted uppercase">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
