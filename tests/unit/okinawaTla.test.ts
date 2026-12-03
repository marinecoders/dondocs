import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { maintainedPackageAction } from '@/lib/maintainedPackageActions';
import { listConditionalPackageInstances } from '@/lib/packageConditional';

afterEach(() => vi.unstubAllGlobals());

it('selects the required documents for okinawa-tla', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname } = new URL(url, 'http://localhost');
    expect(pathname).toBe('/templates/references/okinawa-tla/2022-2023/guide.pdf');
    return new Response(new Uint8Array(await readFile('public' + pathname)));
  });
  const template = await maintainedPackageAction('okinawa-tla');
  const selected = (values: Record<string, string | boolean>) => listConditionalPackageInstances(template, { version: 1, groups: {}, values })
    .filter(member => member.condition === true).map(member => member.memberKey);
  expect(selected({ direction: 'arrival', offBase: false, extension: false, terminalReceipt: false, finalClaim: false }))
    .toEqual(['claim', 'orders', 'receipts', 'data-sheet', 'acknowledgment', 'statement']);
  expect(selected({ direction: 'arrival', offBase: true, extension: true, terminalReceipt: true, finalClaim: true }))
    .toEqual(['claim', 'orders', 'receipts', 'data-sheet', 'acknowledgment', 'statement', 'availability', 'terminal', 'extension', 'quarters']);
  expect(selected({ direction: 'departure', offBase: true, separation: true, billeting: true, extension: true, finalClaim: true }))
    .toEqual(['claim', 'orders', 'receipts', 'statement', 'availability', 'termination', 'itinerary', 'billeting-letter', 'dmo']);
});
