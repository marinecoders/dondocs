import { useState, useCallback, useEffect, useMemo } from 'react';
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
import { captureDocumentScope, recordDocumentHistory, useDocumentsStore } from '@/stores/documentsStore';
import { useFormStore, type NavmcForm10274Data, type Navmc11811Data } from '@/stores/formStore';
import { editForm } from '@/services/forms/documents';
import type { AnswerField, Answers, FormInstance } from '@/services/forms/model';
import type { DocumentData } from '@/types/document';

type FormDraft = Pick<FormInstance, 'answers' | 'rows'>;
type SearchTarget = { value: string } & (
  { update: (value: string) => void } |
  { updateForm: (draft: FormDraft, value: string) => void }
);
type MatchRange = { start: number; end: number };

function editableAnswers(fields: Record<string, AnswerField>, answers: Answers, destination: (draft: FormDraft) => Answers): SearchTarget[] {
  return Object.entries(fields).flatMap(([key, field]) => {
    const value = answers[key];
    if (typeof value !== 'string' || !['text', 'identifier', 'decimal', 'date'].includes(field.kind)) return [];
    return [{ value, updateForm: (draft, next) => { destination(draft)[key] = next; } }];
  });
}

function findRanges(text: string, query: string, caseSensitive: boolean): MatchRange[] {
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const ranges: MatchRange[] = [];
  const expands = haystack.length !== text.length;
  const characters = text[Symbol.iterator]();
  let start = 0;
  let end = 0;
  let foldedEnd = 0;
  // Whole-string lowercasing preserves contextual casing. The individual
  // code points give the lengths needed to map folded offsets back to UTF-16.
  const advanceTo = (offset: number) => {
    while (foldedEnd <= offset) {
      const { value } = characters.next();
      if (value === undefined) break;
      start = end;
      end += value.length;
      foldedEnd += value.toLowerCase().length;
    }
  };
  let from = 0;
  while ((from = haystack.indexOf(needle, from)) !== -1) {
    const matchEnd = from + needle.length;
    if (expands) {
      advanceTo(from);
      const matchStart = start;
      advanceTo(matchEnd - 1);
      ranges.push({ start: matchStart, end });
      from = foldedEnd;
    } else {
      ranges.push({ start: from, end: matchEnd });
      from = matchEnd;
    }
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
              editableAnswers(group.columns, row.answers, draft => draft.rows[key][index].answers))),
        ];
      }
      if (formType !== 'navmc_118_11' && formType !== 'navmc_10274') return [];
      const fields = formType === 'navmc_118_11' ? navmc11811 : navmc10274;
      const update = (key: string, value: string) => {
        if (formType === 'navmc_118_11') setNavmc11811Field(key as keyof Navmc11811Data, value);
        else setNavmc10274Field(key as keyof NavmcForm10274Data, value);
      };
      const textFields = Object.entries(fields).flatMap(([key, value]) => typeof value === 'string'
        ? [{ value, update: (next: string) => update(key, next) }] : []);
      const signatures = fields.signatureBlocks.flatMap((block, index) => (['name', 'statement'] as const).map((key) => ({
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
    const fields: (keyof DocumentData)[] = ['subject', 'from', 'to', 'via'];
    return [
      ...paragraphs.flatMap((paragraph, index) => (['text', 'header'] as const).map((key) => ({
        value: paragraph[key] ?? '', update: (next: string) => updateParagraph(index, { [key]: next }),
      }))),
      ...fields.map((key) => ({ value: (formData[key] as string) || '', update: (next: string) => setField(key, next) })),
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
  const activeMatchIndex = Math.min(currentMatchIndex, Math.max(0, totalMatches - 1));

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
    setCurrentMatchIndex((activeMatchIndex - 1 + totalMatches) % totalMatches);
  }, [totalMatches, activeMatchIndex]);

  const replaceMatches = (selected: typeof matches) => {
    const workspace = useDocumentsStore.getState();
    const document = useDocumentStore.getState();
    if (workspace.currentId !== documentId || workspace.activationEpoch !== activationEpoch
      || document.documentCategory !== documentCategory || document.formType !== formType
      || document.genericForm !== genericForm) return;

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
      const scope = captureDocumentScope();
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
        if ('updateForm' in target) formUpdates.push(draft => target.updateForm(draft, next));
        else target.update(next);
      }
      if (formUpdates.length) editForm(draft => formUpdates.forEach(update => update(draft)));
      else recordDocumentHistory(scope);
    }
    setReplacedCount(count);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!findReplaceOpen) return;

      if (e.key === 'Enter' || e.key === 'F3') {
        e.preventDefault();
        if (e.shiftKey) {
          handleFindPrevious();
        } else {
          handleFindNext();
        }
      }

      if (e.key === 'Escape') {
        setFindReplaceOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [findReplaceOpen, handleFindNext, handleFindPrevious, setFindReplaceOpen]);

  return (
    <Dialog open={findReplaceOpen} onOpenChange={setFindReplaceOpen}>
      <DialogContent className="sm:max-w-md">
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
            {findText && (
              <div className="flex items-center gap-2">
                <Badge variant={totalMatches > 0 ? 'default' : 'secondary'}>
                  {totalMatches > 0 ? `${activeMatchIndex + 1} of ${totalMatches}` : 'No matches'}
                </Badge>
              </div>
            )}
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
              <Button variant="outline" onClick={() => replaceMatches(matches.slice(activeMatchIndex, activeMatchIndex + 1))} disabled={totalMatches === 0}>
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
            Press Enter or F3 for next match, Shift+Enter for previous. {documentCategory === 'forms'
              ? 'Searches the active form’s text fields and signatures.'
              : 'Searches paragraph text and headings, plus the subject, from, to, and via fields.'}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
