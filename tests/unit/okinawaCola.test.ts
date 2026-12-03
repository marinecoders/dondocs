import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { maintainedPackageAction } from '@/lib/maintainedPackageActions';
import { listConditionalPackageInstances } from '@/lib/packageConditional';

afterEach(() => vi.unstubAllGlobals());

it('selects the required documents for okinawa-cola', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname } = new URL(url, 'http://localhost');
    expect(pathname.startsWith('/templates/navmc/11106/1989-01/')).toBe(true);
    return new Response(new Uint8Array(await readFile('public' + pathname)));
  });
  const template = await maintainedPackageAction('okinawa-cola');
  const selected = (values: Record<string, string | boolean>) => listConditionalPackageInstances(template, { version: 1, groups: {}, values })
    .filter(member => member.condition === true).map(member => member.memberKey);
  expect(selected({ coverage: 'mem' })).toEqual(['application', 'orders']);
  for (const coverage of ['both', 'dep']) expect(selected({ coverage })).toEqual(['application', 'orders', 'dependent-arrival']);
});
