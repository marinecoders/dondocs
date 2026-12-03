/** The captions emitted when a generated recipient list crosses a page break. */
export function readRecipientListHeading(value: string): { recipient: string; continuation?: 'forward' | 'continued' } {
  const cue = /^\(\s*(see next page|cont['’]d)\s*\)(?:\s+|$)/i.exec(value);
  return cue
    ? { recipient: value.slice(cue[0].length), continuation: /^see/i.test(cue[1]) ? 'forward' : 'continued' }
    : { recipient: value };
}
