import { expect, it } from 'vitest';
import { packageFieldRegions } from '@/lib/packageFieldRegions';
import { fixtureDefinition } from '../_helpers/formFixture';

it('locates the individual choice when its marks occupy separate PDF boxes', () => {
  const select = document.createElement('select');
  select.dataset.previewField = 'decision';
  select.innerHTML = '<option value="yes">Yes</option><option value="no">No</option>';
  const definition = fixtureDefinition();
  for (const [value, left] of [['yes', 40], ['no', 80]] as const) {
    select.value = value;
    const regions = packageFieldRegions(select, definition, { kind: 'configured', answers: {}, rows: {} });
    expect(regions).toHaveLength(1);
    expect(regions[0].left).toBe(left / 612);
  }
});
