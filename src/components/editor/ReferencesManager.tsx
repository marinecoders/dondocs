import { captureDocumentScope, isCurrentDocumentScope, type DocumentScope } from '@/stores/documentsStore';
import { reviewReferenceChange, type ReviewedReferenceChange } from '@/lib/applyReferenceChange';
import { canReviewReferenceOrder } from '@/lib/referenceCitations';
import { isLegacyReferenceLetter } from '@/lib/referenceLetters';
import { ReferenceChangePreview } from './ReferenceChangePreview';
import { memo, useCallback, useState } from 'react';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, } from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Trash2, Library, Link, AlertTriangle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { HelpTip } from '@/components/ui/help-tip';
import { useDocumentStore } from '@/stores/documentStore';
import { useUIStore } from '@/stores/uiStore';
import type { Reference } from '@/types/document';
import { DOC_TYPE_CONFIG } from '@/types/document';
import { safeUrl } from '@/lib/url-safety';
import { ALL_REFERENCES } from '@/data/references';

interface SortableReferenceProps {
  reference: Reference;
  index: number;
  onRemove: (index: number) => void;
}

// Memoized so typing in reference N doesn't force a re-render of references
// 1..N-1. Store setters are stable and pulled via selectors inside, so the
// parent doesn't need to create fresh callback closures per row each render.
const SortableReference = memo(function SortableReference({
  reference,
  index,
  onRemove,
}: SortableReferenceProps) {
  const updateReference = useDocumentStore((s) => s.updateReference);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: `ref-${index}` });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // Surface unsafe URLs to the user. The same `safeUrl()` chokepoint
  // that protects the PDF/DOCX export silently strips any URL whose
  // scheme isn't in the allowlist. Without UI feedback, the user
  // would never know their `javascript:` / `data:` / `file:` URL
  // was rejected — they'd download a PDF with no link and assume the
  // app was broken. The warning below tells them up front.
  //
  // Only flag NON-EMPTY URLs that fail validation; an empty field is
  // a perfectly normal "no link" state.
  const trimmedUrl = (reference.url ?? '').trim();
  const urlInvalid = trimmedUrl !== '' && safeUrl(trimmedUrl) === null;
  const urlWarningId = `ref-${index}-url-warning`;


  return (
    <div
      ref={setNodeRef}
      style={style}
      // Card-less rows (matching the design): references read lighter than the
      // carded enclosures below, separated by whitespace rather than borders.
      className={`editor-list-row ${isDragging ? 'opacity-50' : ''}`}
    >
      <div className="flex items-start gap-2">
        {/* Drag handle */}
        <button
          type="button"
          aria-label={`Drag to reorder reference ${index + 1}`}
          {...attributes}
          {...listeners}
          className="mt-2 cursor-grab touch-none rounded-sm text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        {/* Letter badge */}
        <Badge variant="secondary" className="mt-2 min-w-[32px] justify-center">
          ({reference.letter})
        </Badge>

        {/* Content */}
        <div className="flex-1 space-y-2">
          <Input
            value={reference.title}
            onChange={(e) => updateReference(index, { title: e.target.value })}
            placeholder="Reference title…"
            id={`reference-title-${index}`}
            aria-label={`Reference (${reference.letter}) title`}
          />
          {urlInvalid && (
            <div
              id={urlWarningId}
              role="alert"
              className="flex items-start gap-1.5 text-xs text-destructive"
            >
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
              <span>
                Unsafe URL — only <code className="font-mono">http</code>,{' '}
                <code className="font-mono">https</code>, and{' '}
                <code className="font-mono">mailto</code> links are allowed.
                This URL won't be embedded in the exported PDF or DOCX.
              </span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Link
              className={`h-4 w-4 ${urlInvalid ? 'text-destructive' : 'text-muted-foreground'}`}
            />
            <Input
              value={reference.url || ''}
              onChange={(e) => updateReference(index, { url: e.target.value })}
              placeholder="URL (optional)"
              className={`text-sm ${urlInvalid ? 'border-destructive focus-visible:ring-destructive' : ''}`}
              aria-label={`Reference (${reference.letter}) URL`}
              aria-invalid={urlInvalid}
              aria-describedby={urlInvalid ? urlWarningId : undefined}
            />
          </div>
        </div>

        {/* Remove button */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onRemove(index)}
          aria-label={`Remove reference ${index + 1}`}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
});

export function ReferencesManager() {
  // Individual selectors so the manager only re-renders when one of these
  // specific slices changes. Setters used only by child rows are pulled
  // inside those rows via their own selectors.
  const documentMode = useDocumentStore((s) => s.documentMode);
  const docType = useDocumentStore((s) => s.docType);
  const references = useDocumentStore((s) => s.references);
  const formData = useDocumentStore((s) => s.formData);
  const setField = useDocumentStore((s) => s.setField);
  const addReference = useDocumentStore((s) => s.addReference);
  const [proposal, setProposal] = useState<ReviewedReferenceChange | null>(null);
  const [feedback, setFeedback] = useState<DocumentScope | null>(null);
  const review = useCallback((order?: readonly number[]) => {
    setFeedback(null);
    setProposal(reviewReferenceChange(order));
  }, []);
  const reviewRemoval = useCallback((removed: number) => {
    review(useDocumentStore.getState().references.map((_, index) => index).filter(index => index !== removed));
  }, [review]);
  const setReferenceLibraryOpen = useUIStore((s) => s.setReferenceLibraryOpen);

  // Get compliance settings
  const config = DOC_TYPE_CONFIG[docType] || DOC_TYPE_CONFIG.naval_letter;
  const isCompliantMode = documentMode === 'compliant';
  const referencesNotAllowed = isCompliantMode && !config.compliance.allowReferences;

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = parseInt(String(active.id).replace('ref-', ''));
      const newIndex = parseInt(String(over.id).replace('ref-', ''));
      const order = references.map((_, index) => index);
      const [moved] = order.splice(oldIndex, 1);
      order.splice(newIndex, 0, moved);
      review(order);
    }
  };

  return (
    <Accordion data-tour="references" type="single" collapsible>
      <AccordionItem value="references">
        <AccordionTrigger>
          <span className="flex items-center gap-2">
            <span className={referencesNotAllowed ? 'text-muted-foreground' : ''}>References</span>
            <Badge variant="secondary" className="min-w-[28px] justify-center tnum">
              {references.length}
            </Badge>
            {referencesNotAllowed && (
              <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
                <Info className="h-3 w-3" />
                Not used by this document type
              </span>
            )}
            <HelpTip>
              <p className="font-medium mb-1">References</p>
              <p className="text-xs">
                Cite directives, orders, or prior correspondence that authorize or relate to this document. References appear as lettered items — (a), (b), (c) — before the body.
              </p>
              <ul className="text-xs mt-2 space-y-1 list-disc list-inside">
                <li><strong>Drag to reorder:</strong> Preview new letters and citation updates before applying</li>
                <li><strong>URLs:</strong> Link reference titles in Word and, when enabled, PDF</li>
                <li><strong>Library:</strong> Browse {ALL_REFERENCES.length} common military references to insert</li>
              </ul>
            </HelpTip>
          </span>
        </AccordionTrigger>
        <AccordionContent>
          <div className="pt-2">
            {/* Compliance restriction notice */}
            {referencesNotAllowed && (
              <div className="flex items-start gap-2 p-3 mb-3 bg-warning/10 border border-warning/30 rounded-lg text-sm">
                <AlertTriangle className="h-4 w-4 text-warning mt-0.5 flex-shrink-0" />
                <div className="text-warning">
                  <span className="font-medium">Per {config.regulations.ref}:</span>{' '}
                  This document type does not include formal reference lines. References should be mentioned within the body text instead.
                  {references.length > 0 && (
                    <span className="block mt-1 text-xs">Your {references.length} reference{references.length !== 1 ? 's are' : ' is'} preserved and will reappear when you switch to a document type that uses them.</span>
                  )}
                </div>
              </div>
            )}

            {proposal && <ReferenceChangePreview proposal={proposal} onClose={() => setProposal(null)} onApplied={() => {
              setProposal(null);
              setFeedback(captureDocumentScope());
            }} />}
            {feedback && isCurrentDocumentScope(feedback) && <p role="status" className="mb-3 text-sm text-muted-foreground">Reference changes applied. Use Undo to restore the previous revision.</p>}
            <div className={referencesNotAllowed ? 'opacity-50 pointer-events-none select-none' : ''}>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={references.map((_, i) => `ref-${i}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {references.map((ref, index) => (
                    <SortableReference
                      key={`ref-${index}`}
                      reference={ref}
                      index={index}
                      onRemove={reviewRemoval}
                    />
                  ))}
                </SortableContext>
              </DndContext>

              {references.length === 0 && (
                <p className="mt-1 mb-2 text-sm text-muted-foreground">
                  No references yet. Add one, or browse the library.
                </p>
              )}

              <div className="flex flex-wrap gap-density-2 mt-[var(--density-space-3)]">
                {references.some(ref => isLegacyReferenceLetter(ref.letter)) && <Button
                  variant="outline" size="sm" onClick={() => review(references.map((_, index) => index))}>Review reference labels</Button>}
                {references.length > 1 && canReviewReferenceOrder(useDocumentStore.getState()) && <Button
                  variant="outline" size="sm" onClick={() => review()}>Review first-citation order</Button>}
                <Button
                  data-tour="reference-add"
                  variant="outline"
                  size="sm"
                  onClick={() => addReference('')}
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add reference
                </Button>
                <Button
                  data-tour="reference-library"
                  variant="outline"
                  size="sm"
                  onClick={() => setReferenceLibraryOpen(true)}
                >
                  <Library className="h-4 w-4 mr-2" />
                  Browse Library
                </Button>
              </div>

              {/* Hyperlinks toggle — simplified to a single line with a help
                  tip; the full explanation lives in the tooltip. */}
              {references.length > 0 && (
                <div className="flex items-center gap-2 mt-3">
                  <Checkbox
                    id="includeHyperlinks"
                    checked={formData.includeHyperlinks || false}
                    onCheckedChange={(checked) => setField('includeHyperlinks', !!checked)}
                  />
                  <Label htmlFor="includeHyperlinks" className="text-sm font-normal cursor-pointer">
                    Include hyperlinks in PDF
                  </Label>
                  <HelpTip>
                    <p className="text-xs">
                      When enabled, references with URLs become clickable hyperlinks in the PDF.
                      Example: link “MCO 1500.52” directly to marines.mil/directives.
                    </p>
                  </HelpTip>
                </div>
              )}
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
