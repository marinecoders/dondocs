import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { maintainedPackageAction } from '@/lib/maintainedPackageActions';
import { listConditionalPackageInstances } from '@/lib/packageConditional';

it('selects the required documents for developmental-counseling', async () => {
  const template = await maintainedPackageAction('developmental-counseling');
  const selected = (values: Record<string, string | boolean>) => listConditionalPackageInstances(template, { version: 1, groups: {}, values })
    .filter(member => member.condition === true).map(member => member.memberKey);
  expect(selected({ session: 'initial', prior: true, signed: false })).toEqual(['counseling']);
  expect(selected({ session: 'follow-up', prior: true, signed: true })).toEqual(['counseling', 'prior-record', 'acknowledgment']);
});
