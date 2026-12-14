import { useState, useCallback, useEffect, useMemo, type KeyboardEvent } from 'react';
import { Search, Replace, ChevronDown, ChevronUp } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { useUIStore } from '@/stores/uiStore';
import { useDocumentStore } from '@/stores/documentStore';
import { captureDocumentScope, isCurrentDocumentScope, recordDocumentHistory, useDocumentsStore } from '@/stores/documentsStore';
import { useFormStore, type NavmcForm10274Data, type Navmc11811Data } from '@/stores/formStore';
import { editForm } from '@/services/forms/documents';
import type { AnswerField, Answers, FormInstance } from '@/services/forms/model';
import type { DocumentData } from '@/types/document';

type FormDraft = Pick<FormInstance, 'answers' | 'rows'>;
type SearchTarget = { label: string; value: string } & (
  { update: (value: string) => void } |
  { updateForm: (draft: FormDraft, value: string) => void }
);
type MatchRange = { start: number; end: number };

const correspondenceFields = { subject: 'Subject', from: 'From', to: 'To', via: 'Via' } satisfies Partial<Record<keyof DocumentData, string>>;
const formFields = {
  actionNo: 'Action number', ssicFileNo: 'SSIC / file number', date: 'Date', from: 'From', to: 'To',
  via: 'Via', orgStation: 'Organization / station', natureOfAction: 'Nature of action', copyTo: 'Copy to',
  references: 'References / authority', enclosures: 'Enclosures', supplementalInfo: 'Supplemental information',
  proposedAction: 'Proposed action', lastName: 'Last name', firstName: 'First name', middleName: 'Middle name',
  edipi: 'EDIPI', remarksText: 'Remarks', remarksTextRight: 'Remarks (right column)', entryDate: 'Entry date',
  box11: 'Box 11 (SRB page)',
} satisfies Record<Exclude<keyof Navmc11811Data | keyof NavmcForm10274Data, 'signatureBlocks'>, string>;

function MatchExcerpt({ target, range }: { target: SearchTarget; range: MatchRange }) {
  const { label, value } = target;
  const { start, end } = range;
  let left = Math.max(0, start - 48);
  let right = Math.min(value.length, end + 48);
  let matchEnd = Math.min(end, start + 96);
  // Do not split a surrogate pair at the excerpt boundaries.
  if ((value.codePointAt(left - 1) ?? 0) > 0xffff) left--;
  if ((value.codePointAt(right - 1) ?? 0) > 0xffff) right++;
  if ((value.codePointAt(matchEnd - 1) ?? 0) > 0xffff) matchEnd--;
  const context = (from: number, to: number) => value.slice(from, to).replace(/(?:\r\n|[\r\n])+/g, ' ↵ ');
  return <div className="rounded-md border border-border px-3 py-2">
    <p className="mb-1 text-xs font-medium">{label}</p>
    <p className="whitespace-pre-wrap break-words text-sm">
      {left > 0 && '…'}{context(left, start)}
      <mark className="rounded-sm bg-accent text-accent-foreground underline decoration-current decoration-2">{value.slice(start, matchEnd)}{matchEnd < end && '…'}</mark>
      {context(end, right)}{right < value.length && '…'}
    </p>
  </div>;
}

function editableAnswers(fields: Record<string, AnswerField>, answers: Answers, destination: (draft: FormDraft) => Answers, groupLabel?: string): SearchTarget[] {
  return Object.entries(fields).flatMap(([key, field]) => {
    const value = answers[key];
    if (typeof value !== 'string' || !['text', 'identifier', 'decimal'].includes(field.kind)) return [];
    return [{ label: groupLabel ? groupLabel + ' · ' + field.label : field.label, value, updateForm: (draft, next) => { destination(draft)[key] = next; } }];
  });
}

function findRanges(text: string, query: string, caseSensitive: boolean): MatchRange[] {
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const ranges: MatchRange[] = [];
  let boundaries: Int32Array | undefined;
  // Whole-string lowercasing preserves contextual casing. Record boundaries
  // only between original code points, so a match cannot consume a letter
  // based solely on part of its lowercase expansion.
  if (haystack.length !== text.length) {
    boundaries = new Int32Array(haystack.length + 1).fill(-1);
    let original = 0, folded = 0;
    for (const character of text) {
      boundaries[folded] = original;
      original += character.length;
      folded += character.toLowerCase().length;
    }
    boundaries[folded] = original;
  }
  const splitsSurrogatePair = (index: number) => (text.codePointAt(index - 1) ?? 0) > 0xffff;
  let from = 0;
  while ((from = haystack.indexOf(needle, from)) !== -1) {
    const matchEnd = from + needle.length;
    const start = boundaries?.[from] ?? from;
    const end = boundaries?.[matchEnd] ?? matchEnd;
    if (start < 0 || end < 0 || splitsSurrogatePair(start) || splitsSurrogatePair(end)) {
      from++;
      continue;
    }
    ranges.push({ start, end });
    from = matchEnd;
  }
  return ranges;
}

export function FindReplaceModal() {
  // Individual selectors — modal only re-renders on its own flag changing.
  const findReplaceOpen = useUIStore((s) => s.findReplaceOpen);
  const setFindReplaceOpen = useUIStore((s) => s.setFindReplaceOpen);
  const { documentCategory, formType, genericForm, formData, setField, paragraphs, updateParagraph } = useDocumentStore();
  const { navmc10274, navmc11811, setNavmc10274Field, setNavmc11811Field } = useFormStore();
  const documentId = useDocumentsStore(s => s.currentId);
  const activationEpoch = useDocumentsStore(s => s.activationEpoch);

  const targets = useMemo<SearchTarget[]>(() => {
    if (documentCategory === 'forms') {
      if (genericForm?.definition.formId === formType) {
        return [
          ...editableAnswers(genericForm.definition.fields, genericForm.answers, draft => draft.answers),
          ...Object.entries(genericForm.definition.rowGroups).flatMap(([key, group]) =>
            (genericForm.rows[key] ?? []).flatMap((row, index) =>
              editableAnswers(group.columns, row.answers, draft => draft.rows[key][index].answers, group.title + ', row ' + (index + 1)))),
        ];
      }
      if (formType !== 'navmc_118_11' && formType !== 'navmc_10274') return [];
      const fields = formType === 'navmc_118_11' ? navmc11811 : navmc10274;
      const update = (key: string, value: string) => {
        if (formType === 'navmc_118_11') setNavmc11811Field(key as keyof Navmc11811Data, value);
        else setNavmc10274Field(key as keyof NavmcForm10274Data, value);
      };
      const textFields = Object.entries(fields).flatMap(([key, value]) => typeof value === 'string'
        ? [{ label: formFields[key as keyof typeof formFields], value, update: (next: string) => update(key, next) }] : []);
      const signatures = fields.signatureBlocks.flatMap((block, index) => (['name', 'statement'] as const).map((key) => ({
        label: 'Signer ' + (index + 1) + (key === 'name' ? ' name' : ' statement'),
        value: block[key] ?? '',
        update: (next: string) => {
          const current = useFormStore.getState();
          const active = formType === 'navmc_118_11' ? current.navmc11811 : current.navmc10274;
          const blocks = active.signatureBlocks.map((item, i) => i === index ? { ...item, [key]: next } : item);
          if (formType === 'navmc_118_11') setNavmc11811Field('signatureBlocks', blocks);
          else setNavmc10274Field('signatureBlocks', blocks);
        },
      })));
      return [...textFields, ...signatures];
    }
    return [
      ...paragraphs.flatMap((paragraph, index) => (['text', 'header'] as const).map((key) => ({
        label: 'Paragraph ' + (index + 1) + (key === 'header' ? ' heading' : ''),
        value: paragraph[key] ?? '', update: (next: string) => updateParagraph(index, { [key]: next }),
      }))),
      ...Object.entries(correspondenceFields).map(([field, label]) => {
        const key = field as keyof typeof correspondenceFields;
        return { label, value: formData[key] || '', update: (next: string) => setField(key, next) };
      }),
    ];
  }, [documentCategory, formType, genericForm, navmc10274, navmc11811, setNavmc10274Field, setNavmc11811Field, paragraphs, formData, setField, updateParagraph]);

  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [replacedCount, setReplacedCount] = useState<number | null>(null);

  const matches = useMemo(() => {
    if (!findText.trim()) return [];
    return targets.flatMap(target => findRanges(target.value, findText, caseSensitive).map(range => ({ target, range })));
  }, [findText, targets, caseSensitive]);

  const totalMatches = matches.length;
  const activeMatchIndex = Math.min(currentMatchIndex, totalMatches - 1);
  const activeMatch = matches[activeMatchIndex];

  // Reset current match when search changes. The match index is also
  // mutated by user navigation (next/prev buttons), so it can't be
  // purely derived from search inputs -- it has to be state. The lint
  // rule prefers we set it from a callback rather than synchronously
  // in an effect body, but useRegisterSW-style external subscription
  // doesn't apply here (the trigger IS a React prop change). Suppressed.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentMatchIndex(0);
    setReplacedCount(null);
  }, [findText, caseSensitive, documentCategory, formType, documentId, activationEpoch, findReplaceOpen]);

  const handleFindNext = useCallback(() => {
    if (totalMatches === 0) return;
    setCurrentMatchIndex((activeMatchIndex + 1) % totalMatches);
  }, [totalMatches, activeMatchIndex]);

  const handleFindPrevious = useCallback(() => {
    if (totalMatches === 0) return;
    setCurrentMatchIndex(activeMatchIndex < 0 ? totalMatches - 1 : (activeMatchIndex - 1 + totalMatches) % totalMatches);
  }, [totalMatches, activeMatchIndex]);

  const replaceMatches = (selected: typeof matches, advance = false) => {
    const scope = captureDocumentScope();
    const document = useDocumentStore.getState();
    if (!isCurrentDocumentScope(scope) || scope.documentId !== documentId || scope.epoch !== activationEpoch
      || document.documentCategory !== documentCategory || document.formType !== formType
      || document.genericForm !== genericForm) return;
    if (documentCategory === 'forms') {
      const forms = useFormStore.getState();
      if (formType === 'navmc_10274' && forms.navmc10274 !== navmc10274
        || formType === 'navmc_118_11' && forms.navmc11811 !== navmc11811) return;
    } else if (document.paragraphs !== paragraphs || document.formData !== formData) return;

    const changes = new Map<SearchTarget, MatchRange[]>();
    let count = 0;
    for (const { target, range } of selected) {
      if (target.value.slice(range.start, range.end) === replaceText) continue;
      const ranges = changes.get(target) ?? [];
      if (!changes.has(target)) changes.set(target, ranges);
      ranges.push(range);
      count++;
    }

    if (changes.size) {
      const formUpdates: ((draft: FormDraft) => void)[] = [];
      recordDocumentHistory(scope);
      for (const [target, ranges] of changes) {
        // Build from the original UTF-16 spans so all replacement text is literal.
        let next = '';
        let offset = 0;
        for (const range of ranges) {
          next += target.value.slice(offset, range.start) + replaceText;
          offset = range.end;
        }
        next += target.value.slice(offset);
        if (advance) {
          // Replacing one occurrence may insert the search text again. Move to
          // the first match after the replacement, including in later fields.
          const firstInTarget = matches.findIndex(match => match.target === target);
          const replacementStart = ranges[0].start;
          const replacementEnd = replacementStart + replaceText.length;
          const replacementMatches = findRanges(next, findText, caseSensitive);
          const nextInTarget = replacementMatches.findIndex(range => range.start >= replacementEnd);
          const hasLaterField = matches.at(-1)?.target !== target;
          const introducedMatch = replacementMatches.some(range => range.end > replacementStart && range.start < replacementEnd);
          const nextIndex = nextInTarget < 0 && !hasLaterField && introducedMatch
            ? -1 : firstInTarget + (nextInTarget < 0 ? replacementMatches.length : nextInTarget);
          setCurrentMatchIndex(nextIndex);
        }
        if ('updateForm' in target) formUpdates.push(draft => target.updateForm(draft, next));
        else target.update(next);
      }
      if (formUpdates.length) editForm(draft => formUpdates.forEach(update => update(draft)));
      else recordDocumentHistory(scope);
    } else if (advance) {
      handleFindNext();
    }
    setReplacedCount(count);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'F3' && (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement))) return;
    event.preventDefault();
    if (event.shiftKey) handleFindPrevious();
    else handleFindNext();
  };

  return (
    <Dialog open={findReplaceOpen} onOpenChange={setFindReplaceOpen}>
      <DialogContent className="sm:max-w-md" onKeyDown={handleKeyDown}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Search className="h-5 w-5" />
            Find and replace
          </DialogTitle>
          <DialogDescription className="sr-only">
            Search editable text in the active document and optionally replace matches.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Find */}
          <div className="space-y-2">
            <Label htmlFor="find">Find</Label>
            <div className="flex gap-2">
              <Input
                id="find"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="Search text…"
                autoFocus
              />
              <Button variant="outline" size="icon" aria-label="Previous match" onClick={handleFindPrevious} disabled={totalMatches === 0}>
                <ChevronUp className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" aria-label="Next match" onClick={handleFindNext} disabled={totalMatches === 0}>
                <ChevronDown className="h-4 w-4" />
              </Button>
            </div>
            <div aria-live="polite" aria-atomic="true" className="space-y-2">
              {findText && (
                <Badge variant={totalMatches > 0 ? 'default' : 'secondary'}>
                  {totalMatches === 0 ? 'No matches' : activeMatch
                    ? `${activeMatchIndex + 1} of ${totalMatches}` : 'No later matches. Use Next match to start again.'}
                </Badge>
              )}
              {activeMatch && <MatchExcerpt {...activeMatch} />}
            </div>
          </div>

          {/* Replace */}
          <div className="space-y-2">
            <Label htmlFor="replace">Replace with</Label>
            <div className="flex gap-2">
              <Input
                id="replace"
                value={replaceText}
                onChange={(e) => { setReplaceText(e.target.value); setReplacedCount(null); }}
                placeholder="Replacement text…"
              />
              <Button variant="outline" onClick={() => { if (activeMatch) replaceMatches([activeMatch], true); }} disabled={!activeMatch}>
                <Replace className="h-4 w-4 mr-1" />
                Replace
              </Button>
            </div>
          </div>

          {/* Options */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Checkbox
                id="caseSensitive"
                checked={caseSensitive}
                onCheckedChange={(checked) => setCaseSensitive(!!checked)}
              />
              <Label htmlFor="caseSensitive" className="text-sm font-normal cursor-pointer">
                Case sensitive
              </Label>
            </div>
            <Button variant="outline" onClick={() => { replaceMatches(matches); setCurrentMatchIndex(0); }} disabled={totalMatches === 0}>
              Replace All
            </Button>
          </div>
          <div role="status" className={replacedCount === null ? 'sr-only' : 'text-xs'}>
            {replacedCount === 0 ? 'No text changed.' : replacedCount !== null && `Replaced ${replacedCount} ${replacedCount === 1 ? 'match' : 'matches'}.`}
          </div>

          {/* Help text */}
          <p className="text-xs text-muted-foreground">
            Press Enter in a text field or F3 for the next match. Hold Shift for the previous match. {documentCategory === 'forms'
              ? 'Searches the active form’s text fields and signatures.'
              : 'Searches paragraph text and headings, plus the subject, from, to, and via fields.'}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
