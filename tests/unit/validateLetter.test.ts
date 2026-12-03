import { manualRequest } from '../_helpers/manualPacket';
import { companionSl3 } from '../_helpers/companionSl3';
import { companionVolume } from '../_helpers/companionVolume';
/**
 * The rules both transports enforce.
 *
 * These were only reachable through a running HTTP server or a spawned MCP
 * process, which is backwards: the shared rules deserve the cheapest test and
 * the transports should only have to prove they call them. The rule set exists
 * because the two once diverged — MCP had no emptiness check and returned a
 * letterhead over a blank page as a success.
 *
 * @vitest-environment node
 */
import { companionPublication } from '../_helpers/companionPublication';
import { describe, it, expect } from 'vitest';
import { validateLetter, DOC_TYPES, FORMATS, CLASSIFICATION_LEVELS, PORTION_MARKINGS, ENDORSEMENT_TYPES } from '../../companion/validateLetter';

const OK = { docType: 'naval_letter', subject: 'SUBJECT' } as const;

const ENDORSED = { ordinal: 'FIRST', basicLetterId: 'CO 1st Bn ltr 5216 of 8 Sep 26' };
const ENDORSED_NEW_PAGE = { ssic: '5216', endorsement: { ...ENDORSED, startingPageNumber: 2 } };

describe('docType', () => {
  it.each(DOC_TYPES.filter((type) => type !== 'sl4'))('accepts %s', (docType) => {
    const endorsement = docType === 'new_page_endorsement' ? ENDORSED_NEW_PAGE : { endorsement: ENDORSED };
    const body = docType === 'technical_volume' ? companionVolume() : docType === 'tm_ietm_front_matter' ? manualRequest() : docType === 'sl3' ? companionSl3() : docType === 'i_type' ? companionPublication() : ENDORSEMENT_TYPES.includes(docType) ? { ...OK, docType, ...endorsement } : { ...OK, docType };
    expect(validateLetter(body)).toEqual([]);
  });

  it('names the offending value and the allowed set', () => {
    const [problem] = validateLetter({ ...OK, docType: 'invoice' });
    expect(problem).toContain('"invoice"');
    // A caller that cannot see the options has to guess.
    for (const t of DOC_TYPES) { expect(problem).toContain(t); }
  });

  it('rejects a missing docType', () => {
    expect(validateLetter({ subject: 'S' }).join(' ')).toMatch(/unknown docType/);
  });
});

describe('format', () => {
  it.each(FORMATS)('accepts %s', (format) => {
    expect(validateLetter({ ...OK, format: format as 'pdf' | 'docx' })).toEqual([]);
  });

  it('treats an omitted format as valid — pdf is the default', () => {
    expect(validateLetter(OK)).toEqual([]);
  });

  it('rejects an unsupported format', () => {
    expect(validateLetter({ ...OK, format: 'rtf' as never }).join(' ')).toMatch(/unknown format "rtf"/);
  });
});

describe('nothing to render', () => {
  // The rule MCP was missing. A letter with neither is a blank page.
  it('refuses a request with no subject and no paragraphs', () => {
    expect(validateLetter({ docType: 'naval_letter' }).join(' ')).toMatch(/nothing to render/);
  });

  it('accepts a subject alone', () => {
    expect(validateLetter({ docType: 'naval_letter', subject: 'S' })).toEqual([]);
  });

  it('accepts a paragraph alone', () => {
    expect(validateLetter({ docType: 'naval_letter', paragraphs: [{ text: 'Body.' }] })).toEqual([]);
  });

  it('treats an empty paragraph array as nothing', () => {
    expect(validateLetter({ docType: 'naval_letter', paragraphs: [] }).join(' ')).toMatch(/nothing to render/);
  });
});

describe('collection shapes', () => {
  // Without these a string where an array belongs reaches the generator and
  // surfaces as a 500 — blaming us for the caller's mistake.
  it.each(['paragraphs', 'references', 'enclosures', 'copyTo', 'distribution', 'via'])(
    'rejects a string where %s should be an array', (field) => {
      const problems = validateLetter({ ...OK, [field]: 'not an array' } as never);
      expect(problems.join(' ')).toMatch(new RegExp(`${field} must be an array, got string`));
    });

  it.each(['unit', 'signature'])('rejects an array where %s should be an object', (field) => {
    expect(validateLetter({ ...OK, [field]: [] } as never).join(' ')).toMatch(`${field} must be an object`);
  });

  it('names the index of a bad paragraph', () => {
    const problems = validateLetter({
      ...OK, paragraphs: [{ text: 'fine' }, { text: 42 }, { text: 'also fine' }],
    } as never);
    expect(problems.join(' ')).toMatch(/paragraphs\[1\]\.text must be a string/);
    expect(problems.join(' ')).not.toMatch(/paragraphs\[0\]/);
  });
});

describe('reporting', () => {
  it('returns every problem at once, not the first', () => {
    // One round-trip should be enough for a caller to fix its request.
    const problems = validateLetter({ docType: 'invoice', format: 'rtf', paragraphs: 'no' } as never);
    expect(problems.join(' ')).toMatch(/unknown docType/);
    expect(problems.join(' ')).toMatch(/unknown format/);
    expect(problems.join(' ')).toMatch(/paragraphs must be an array/);
  });

  it('does not also claim "nothing to render" when paragraphs is a string', () => {
    // The emptiness check reads `paragraphs?.length`, and a string has one. The
    // shape rule already rejects the request, so the caller gets one accurate
    // complaint instead of a contradictory pair.
    const problems = validateLetter({ docType: 'naval_letter', paragraphs: 'no' } as never);
    expect(problems.join(' ')).toMatch(/paragraphs must be an array/);
    expect(problems.join(' ')).not.toMatch(/nothing to render/);
  });

  it('returns an empty array for a valid request, never null', () => {
    const problems = validateLetter(OK);
    expect(Array.isArray(problems)).toBe(true);
    expect(problems).toHaveLength(0);
  });
});

describe('classification', () => {
  it('lists the levels the generator renders', () => {
    expect(CLASSIFICATION_LEVELS).toEqual(['unclassified', 'cui', 'confidential', 'secret', 'top_secret', 'top_secret_sci']);
  });

  it('refuses a level outside the list, which would render unmarked', () => {
    expect(validateLetter({ ...OK, classification: { level: 'SECRET' } } as never).join(' ')).toMatch(/classification\.level/);
  });

  it('refuses a custom banner alongside a level: the generator prints one or the other', () => {
    expect(validateLetter({ ...OK, classification: { level: 'secret', custom: 'X' } }).join(' ')).toMatch(/classification\.custom/);
  });

  it('accepts a custom banner alone', () => {
    expect(validateLetter({ ...OK, classification: { custom: 'X' } })).toEqual([]);
  });
});

describe('portion marks', () => {
  it('lists the marks the generator prints', () => {
    expect(PORTION_MARKINGS).toEqual(['U', 'CUI', 'FOUO', 'C', 'S', 'TS']);
  });

  it('refuses a mark outside the list by paragraph: the generator places it in the .tex as given', () => {
    const body = { ...OK, paragraphs: [{ text: 'a' }, { text: 'b', portionMarking: '\\input{x}' }] } as never;
    expect(validateLetter(body).join(' ')).toMatch(/paragraphs\[1\]\.portionMarking/);
  });
});

describe('endorsements', () => {
  // A bare "ENDORSEMENT" heading looks rendered and says nothing, the same
  // failure the blank-page rule refuses.
  it('names the two endorsement types', () => {
    expect(ENDORSEMENT_TYPES).toEqual(['same_page_endorsement', 'new_page_endorsement']);
  });

  it.each(ENDORSEMENT_TYPES)('%s needs its ordinal and the letter being endorsed', (docType) => {
    const problems = validateLetter({ ...OK, docType }).join(' ');
    expect(problems).toMatch(/endorsement\.ordinal/);
    expect(problems).toMatch(/endorsement\.basicLetterId/);
    expect(validateLetter({ ...OK, docType, endorsement: { ordinal: 'FIRST' } } as never).join(' ')).toMatch(/basicLetterId/);
    expect(validateLetter({ ...OK, docType, endorsement: 'FIRST' } as never).join(' ')).toMatch(/endorsement/);
    expect(validateLetter({ ...OK, docType, endorsement: { ordinal: 1, basicLetterId: null } } as never).join(' ')).toMatch(/basicLetterId/);
    const valid = docType === 'new_page_endorsement' ? ENDORSED_NEW_PAGE : { endorsement: ENDORSED };
    expect(validateLetter({ ...OK, docType, ...valid })).toEqual([]);
  });

  it('ignores the block on any other type', () => {
    expect(validateLetter({ ...OK, endorsement: ENDORSED })).toEqual([]);
  });
});

describe('out', () => {
  // These fail at the write, after a full render, with an errno the model
  // cannot act on; refusing them up front names the field.
  it('refuses a NUL byte', () => {
    expect(validateLetter({ ...OK, out: 'x\u0000y.pdf' }).join(' ')).toMatch(/out.*NUL/);
  });

  it('refuses a path component over 255 bytes', () => {
    expect(validateLetter({ ...OK, out: 'a'.repeat(256) + '.pdf' }).join(' ')).toMatch(/out.*255/);
    expect(validateLetter({ ...OK, out: 'sub/' + 'a'.repeat(256) + '.pdf' }).join(' ')).toMatch(/out.*255/);
  });

  it('accepts a long path of legal components', () => {
    expect(validateLetter({ ...OK, out: `${'a'.repeat(200)}/${'b'.repeat(200)}.pdf` })).toEqual([]);
  });

  it('refuses a non-string over the door that has no schema', () => {
    expect(validateLetter({ ...OK, out: 5 } as never).join(' ')).toMatch(/out must be a string/);
  });
});
