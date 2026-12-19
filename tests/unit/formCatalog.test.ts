import { expect, it } from 'vitest';
import { splitFormName } from '@/services/formCatalog';

it.each([
  ['DD Form 368 – Request for Conditional Release', 'DD Form 368', 'Request for Conditional Release'],
  ['JAGMAN A-1-e - Education assistance reimbursement notice', 'JAGMAN A-1-e', 'Education assistance reimbursement notice'],
  ['NAVMC 10132—Unit Punishment Book', 'NAVMC 10132', 'Unit Punishment Book'],
  ['DD Form 12 - First part - second part', 'DD Form 12', 'First part - second part'],
  ['A standalone title', '', 'A standalone title'],
  ['DD Form 12 – ', '', 'DD Form 12 –'],
])('renders %s as a single catalog label', (name, number, title) => {
  expect(splitFormName(name)).toEqual({ number, title });
});
