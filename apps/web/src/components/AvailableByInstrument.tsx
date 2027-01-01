import type { InstrumentTotal } from '../lib/assignmentGrid';

interface AvailableByInstrumentProps {
  totals: InstrumentTotal[];
  className?: string;
}

export function AvailableByInstrument({
  totals,
  className,
}: AvailableByInstrumentProps): JSX.Element | null {
  if (totals.length === 0) return null;
  return (
    <div
      aria-label="Available players by instrument"
      className={`rounded border border-slate-200 bg-slate-50 px-3 py-2.5${className ? ` ${className}` : ''}`}
    >
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
        Available by instrument
      </p>
      <div className="flex flex-wrap gap-2">
        {totals.map((item) => (
          <span
            key={item.instrumentId}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${
              item.count === 0
                ? 'border-slate-200 bg-white text-slate-400'
                : 'border-slate-300 bg-white text-charcoal'
            }`}
          >
            <span>{item.instrumentName}</span>
            <span className="font-semibold tabular-nums">{item.count}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
