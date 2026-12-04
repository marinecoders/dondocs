import { SL3_PORTIONS } from '@/data/techpub/sl3';
import { useClassificationPolicy } from '@/hooks/useClassificationPolicy';
import { isPortionMarkingAllowed } from '@/lib/portionMarkings';
import type { PortionMarking } from '@/types/document';

export function PublicationPortionField({ label, value, onChange }: {
  label: string;
  value: PortionMarking;
  onChange: (value: PortionMarking) => void;
}) {
  const { allowedLevels, status } = useClassificationPolicy();
  const allowed = SL3_PORTIONS.filter(mark => isPortionMarkingAllowed(mark, allowedLevels));
  const retained = !allowed.includes(value);
  const unavailable = status === 'ready' && retained;
  return (
    <label className="block min-w-0 space-y-2 text-sm">
      {label}
      <select
        className="min-h-11 w-full rounded-md border bg-background p-2"
        value={value}
        aria-invalid={unavailable || undefined}
        onChange={event => {
          const next = event.target.value as PortionMarking;
          if (allowed.includes(next)) onChange(next);
        }}
      >
        {retained && <option value={value} disabled>
          {value}{unavailable ? ' · Unavailable on this deployment' : ''}
        </option>}
        {allowed.map(mark => <option key={mark} value={mark}>{mark}</option>)}
      </select>
    </label>
  );
}
