import { barClassNames, barLabels, type BarKind } from './bar-styles';

const kinds: BarKind[] = ['running', 'approved', 'proposed', 'complete', 'released'];

// What the bar styles mean, under the timeline.
export function ScheduleLegend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted">
      {kinds.map((kind) => (
        <li key={kind} className="flex items-center gap-1.5">
          <span aria-hidden className={`inline-block h-3 w-6 ${barClassNames[kind]}`} />
          {barLabels[kind]}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="inline-block h-3 border-l-2 border-dashed border-fault" />
        Now
      </li>
    </ul>
  );
}
