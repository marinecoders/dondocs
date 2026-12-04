import { ParagraphDictationButton } from './ParagraphDictationButton';
import { captureDocumentScope, type DocumentScope } from '@/stores/documentsStore';
import type { PlainEditorSelection } from '@/lib/editorTextSelection';
import { beginDocumentTask, isCurrentDocumentTask } from '@/lib/documentTask';
import { prepareFigureUpload } from '@/lib/prepareFigureUpload';
import { inspectRasterImage } from '@/services/docx/imageAssets';
import { figureExtension } from '@/lib/figures';
import { InputWithVariables } from '@/components/ui/variable-autocomplete';
import { runFileImport } from '@/lib/fileImports';
import { Label } from '@/components/ui/label';
import { useUIStore } from '@/stores/uiStore';
import { getEditorSections } from '@/lib/editorSections';
import { deriveOverallClassLevel } from '@/lib/overallClassification';
import type { ClassificationLevel } from '@/lib/domainClassification';
import { isPortionMarkingAllowed } from '@/lib/portionMarkings';
import { useClassificationPolicy } from '@/hooks/useClassificationPolicy';
import { unfilled } from '@/lib/requiredField';
import { PUBLICATION_SECTIONS, publicationSection, type PublicationSection } from '@/data/techpub/sections';
import { memo, useCallback, useMemo, useState } from 'react';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, } from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Trash2, ChevronRight, ChevronLeft, ArrowUp, ArrowDown, AlertTriangle, Library, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ParagraphCommentsButton } from './ParagraphCommentsButton';
import { IconTip } from '@/components/ui/icon-tip';
import { Input } from '@/components/ui/input';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { VariableChipEditor } from '@/components/ui/variable-chip-editor';
import { HelpTip } from '@/components/ui/help-tip';
import { useDocumentStore } from '@/stores/documentStore';
import { I_TYPE_TABLES, tableSpec } from '@/data/techpub/tables';
import { useSnippetsStore } from '@/stores/snippetsStore';
import { showAppAlert } from '@/stores/alertStore';
import { withAttachmentStaging, persistAttachment } from '@/lib/attachments';
import { DOC_TYPE_CONFIG, type PortionMarking, type CalloutKind, type Paragraph } from '@/types/document';
import { calculateLabels, canIndentAt } from '@/lib/paragraphUtils';
import { cn } from '@/lib/utils';
import { BodyTableEditor } from './BodyTableEditor';
import { WordSourceNotice } from './WordSourceNotice';

/** What a technical publication paragraph can be. `callout`, `procedure`,
 *  `appendix` and `figure` are separate optional fields on Paragraph but are
 *  mutually exclusive in practice -- a step is not also a warning -- so the
 *  editor offers one choice rather than four flags that can disagree. */
const BLOCK_KINDS = [
  { value: 'paragraph', short: '¶', name: 'Paragraph' },
  { value: 'step', short: 'Step', name: 'Procedural step' },
  { value: 'warning', short: 'WARN', name: 'WARNING — injury or death' },
  { value: 'caution', short: 'CAUT', name: 'CAUTION — damage to equipment' },
  { value: 'note', short: 'NOTE', name: 'NOTE' },
  { value: 'appendix', short: 'APPX', name: 'Appendix — lettered A, B, C; heading is its title' },
  { value: 'figure', short: 'FIG', name: 'Figure — an image with a numbered title; the text is the title' },
] as const;

type BlockKind = (typeof BLOCK_KINDS)[number]['value'];

function blockKind(callout: CalloutKind | undefined, procedure: boolean | undefined, appendix: boolean | undefined, figure?: Paragraph['figure']): BlockKind {
  return callout ?? (figure ? 'figure' : appendix ? 'appendix' : procedure ? 'step' : 'paragraph');
}

function setBlockKind(value: BlockKind): Partial<Paragraph> {
  return {
    publicationSection: undefined,
    callout: value === 'warning' || value === 'caution' || value === 'note' ? (value as CalloutKind) : undefined,
    procedure: value === 'step' ? true : undefined,
    appendix: value === 'appendix' ? true : undefined,
    figure: value === 'figure' ? {} : undefined,
  };
}

// Per-paragraph portion marks (official CNSI/ISOO palette; brighter variants in
// dark mode). The gutter chip opens a menu with the deployment's choices.
const PORTION_MARKS: { value: PortionMarking; label: string; name: string; color: string }[] = [
  { value: 'U', label: '(U)', name: 'Unclassified', color: 'text-[#007A33] dark:text-[#3DBE6B]' },
  { value: 'CUI', label: '(CUI)', name: 'Controlled Unclassified', color: 'text-[#502B85] dark:text-[#9572D4]' },
  { value: 'C', label: '(C)', name: 'Confidential', color: 'text-[#0033A0] dark:text-[#5B7FD9]' },
  { value: 'S', label: '(S)', name: 'Secret', color: 'text-[#C8102E] dark:text-[#E74C5C]' },
  { value: 'TS', label: '(TS)', name: 'Top Secret', color: 'text-[#B45309] dark:text-[#FFA940]' },
];

const UNMARKED = { label: 'Mark', name: 'Unmarked', color: 'text-muted-foreground' };

function countWords(text: string): number {
  if (!text || !text.trim()) return 0;
  const clean = text
    .replace(/\{\{[A-Z0-9_]+\}\}/g, 'x')
    .replace(/\*\*|__|\*/g, '')
    .replace(/\\(textbf|textit|underline)\{([^}]*)\}/g, '$2');
  return clean.trim().split(/\s+/).length;
}

interface BlockRowProps {
  paragraphId: string | undefined;
  index: number;
  level: number;
  text: string;
  header: string | undefined;
  portionMarking: PortionMarking | undefined;
  label: string;
  autoFocus: boolean;
  showPortionMarking: boolean;
  availablePortionMarks: readonly (typeof PORTION_MARKS)[number][];
  allowedLevels: readonly ClassificationLevel[];
  markingPolicyReady: boolean;
  showBlockKind: boolean;
  allowBusinessFigure: boolean;
  allowDictation: boolean;
  callout: CalloutKind | undefined;
  procedure: boolean | undefined;
  appendix: boolean | undefined;
  figure: Paragraph['figure'];
  bodyTable: Paragraph['bodyTable'];
  tableKey: string | undefined;
  disableIndent: boolean;
  /** Whether a deeper indent is currently legal (≤ one level below the block
   *  above). Drives the button's disabled state; the store also enforces it. */
  canIndent: boolean;
  requestFocus: (index: number) => void;
}

// Memoized so typing in one block doesn't re-render the others. The block-nav
// callbacks read the live store via getState(), so they don't need to be passed
// as (identity-changing) props — only the small set of primitives above.
const BlockRow = memo(function BlockRow({
  paragraphId,
  index,
  level,
  text,
  header,
  portionMarking,
  label,
  autoFocus,
  showPortionMarking,
  availablePortionMarks,
  allowedLevels,
  markingPolicyReady,
  showBlockKind,
  allowBusinessFigure,
  allowDictation,
  callout,
  procedure,
  appendix,
  figure,
  bodyTable,
  tableKey,
  disableIndent,
  canIndent,
  requestFocus,
}: BlockRowProps) {
  const updateParagraph = useDocumentStore((s) => s.updateParagraph);
  const businessFigure = useDocumentStore(s => s.docType === 'business_letter') || figure?.placement === 'body';
  const section = useDocumentStore((s) => publicationSection(s.paragraphs[index] ?? {}));
  const footnotes = useDocumentStore((s) => s.paragraphs[index]?.tableFootnotes);
  const removeParagraph = useDocumentStore((s) => s.removeParagraph);
  const indentParagraph = useDocumentStore((s) => s.indentParagraph);
  const outdentParagraph = useDocumentStore((s) => s.outdentParagraph);
  const addParagraph = useDocumentStore((s) => s.addParagraph);
  const insertParagraphs = useDocumentStore((s) => s.insertParagraphs);
  const reorderParagraphs = useDocumentStore((s) => s.reorderParagraphs);

  // Derive header-input visibility from the prop plus a local "user clicked
  // + heading" flag, rather than seeding state once. Deriving means a header
  // populated externally — e.g. a Backspace-merge moving a heading up into this
  // (headerless) block — shows immediately, without a setState-in-effect.
  const [wantsHeader, setWantsHeader] = useState(false);
  const [figureError, setFigureError] = useState('');
  const [textSelection, setTextSelection] = useState<{ range: PlainEditorSelection; owner: DocumentScope | null } | null>(null);
  const showHeader = !!header || wantsHeader;

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `block-${index}`,
  });

  const onEnter = useCallback(() => {
    addParagraph('', level, index);
    requestFocus(index + 1);
  }, [addParagraph, level, index, requestFocus]);

  const onMove = useCallback(
    (dir: -1 | 1) => {
      const total = useDocumentStore.getState().paragraphs.length;
      const j = index + dir;
      if (j < 0 || j >= total) return;
      reorderParagraphs(index, j);
      requestFocus(j);
    },
    [reorderParagraphs, index, requestFocus]
  );

  // A multi-paragraph paste becomes real blocks. If this block is empty, the
  // first segment fills it and the rest follow; otherwise the existing text is
  // kept and every segment is inserted after it (never clobbers work).
  const onSplitPaste = useCallback(
    (segments: string[]) => {
      const empty = !(useDocumentStore.getState().paragraphs[index]?.text ?? '').trim();
      if (empty) {
        updateParagraph(index, { text: segments[0] });
        if (segments.length > 1) insertParagraphs(index, segments.slice(1), level);
        requestFocus(index + segments.length - 1);
      } else {
        insertParagraphs(index, segments, level);
        requestFocus(index + segments.length);
      }
    },
    [index, level, updateParagraph, insertParagraphs, requestFocus]
  );

  // Backspace at the very start of the block: empty block removes itself, an
  // indented block outdents, otherwise its text merges into the previous block —
  // mirroring how a printed paragraph collapses upward.
  const onBackspaceAtStart = useCallback((): boolean => {
    const paras = useDocumentStore.getState().paragraphs;
    const me = paras[index];
    if (!me) return false;
    if (!me.text.trim()) {
      if (paras.length > 1) {
        removeParagraph(index);
        requestFocus(Math.max(0, index - 1));
        return true;
      }
      return false; // never delete the last remaining block
    }
    if (index > 0) {
      const prev = paras[index - 1];
      updateParagraph(index - 1, {
        text: prev.text + me.text,
        // Keep the absorbed block's heading/portion mark if the target doesn't
        // already carry one, rather than silently dropping them on merge.
        header: prev.header || me.header,
        portionMarking: prev.portionMarking ?? me.portionMarking,
      });
      removeParagraph(index);
      requestFocus(index - 1);
      return true;
    }
    if (me.level > 0) {
      outdentParagraph(index);
      return true;
    }
    return false;
  }, [index, removeParagraph, updateParagraph, outdentParagraph, requestFocus]);

  // The table this paragraph carries, by the name the template gives it.
  const attachedTable = tableKey ? tableSpec(tableKey)?.name ?? tableKey : undefined;

  const mark = portionMarking
    ? PORTION_MARKS.find(m => m.value === portionMarking) ??
      { label: `(${portionMarking})`, name: portionMarking, color: PORTION_MARKS[1].color }
    : UNMARKED;
  const retainedMark = !!portionMarking && !availablePortionMarks.some(m => m.value === portionMarking);
  const graphicMark = figure?.portionMarking;
  const retainedGraphicMark = !!graphicMark && !availablePortionMarks.some(m => m.value === graphicMark);
  const markUnavailable = markingPolicyReady && !!portionMarking && !isPortionMarkingAllowed(portionMarking, allowedLevels);
  const graphicMarkUnavailable = markingPolicyReady && !!graphicMark && !isPortionMarkingAllowed(graphicMark, allowedLevels);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    marginLeft: `${level * 24}px`,
  };

  return (
    <div
      ref={setNodeRef}
      data-paragraph-id={paragraphId}
      style={style}
      className={cn(
        'workspace-paragraph group relative grid grid-cols-[23px_1fr] items-start gap-2 rounded-sm py-2 mb-4',
        isDragging && 'opacity-60'
      )}
    >
      {/* Drag handle — revealed on row hover/focus, sits in the left margin. */}
      <button
        {...attributes}
        {...listeners}
        aria-label="Drag to reorder"
        title="Drag to reorder"
        className="absolute -left-5 top-4 cursor-grab touch-none active:cursor-grabbing text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70 focus-visible:opacity-100"
      >
        <GripVertical className="h-4 w-4" />
      </button>

      {/* Gutter label — tabular, serif, like the printed page. The label pattern
          cycles every 4 levels (1./a./(1)/(a)); per SECNAV Ch 7 the deeper
          levels 4–7 repeat those patterns but underlined, which is exactly what
          the LaTeX/PDF renders — mirror it here so "(a)" at level 3 and level 7
          aren't indistinguishable in the editor. */}
      <div className="select-none pt-1 text-xs leading-6 text-muted-foreground tnum">
        <span className={level >= 4 ? 'underline' : undefined}>{label}</span>
      </div>

      <div className="min-w-0">
        {showBlockKind && procedure && header?.trim() && <p className="text-xs text-destructive">Steps do not have titles. Move this heading to the containing procedure and clear the step heading.</p>}
        {showBlockKind && !bodyTable && level === 0 && !callout && !procedure && !appendix && !figure && (
          <label className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
            Section
            <select
              aria-label={`Publication section ${index + 1}`}
              className="max-w-full rounded border border-input bg-background p-1"
              value={section ?? ''}
              onChange={(e) => {
                const key = e.target.value as PublicationSection;
                updateParagraph(index, {
                  publicationSection: key || undefined,
                  ...(key ? { header: key === 'procedures' && header ? header : PUBLICATION_SECTIONS[key] } : {}),
                });
              }}
            >
              <option value="">Choose section</option>
              {Object.entries(PUBLICATION_SECTIONS).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
        )}
        {showHeader && (
          <Input
            aria-label={`Heading for paragraph ${index + 1}`}
            data-paragraph-field="header"
            value={header || ''}
            autoFocus={!header}
            onChange={(e) => updateParagraph(index, { header: e.target.value })}
            onBlur={() => {
              if (!header) setWantsHeader(false);
            }}
            placeholder="Heading"
            className="paragraph-heading mb-1 h-7 border-none bg-transparent px-0 font-serif text-serif-body font-semibold underline shadow-none dark:bg-transparent focus-visible:ring-0"
          />
        )}
        <div className="flex items-baseline gap-1">
          {(showBlockKind || allowBusinessFigure) && !bodyTable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Block kind: ${blockKind(callout, procedure, appendix, figure)}. Change`}
                  title={showBlockKind ? 'Choose the technical publication block kind' : 'Choose a paragraph or an image with a caption'}
                  className="shrink-0 rounded-sm px-1 font-serif text-serif-body font-semibold text-muted-foreground outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {BLOCK_KINDS.find((k) => k.value === blockKind(callout, procedure, appendix, figure))?.short}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-48 max-w-[calc(100vw-2rem)]">
                <DropdownMenuRadioGroup
                  value={blockKind(callout, procedure, appendix, figure)}
                  onValueChange={(v) => updateParagraph(index, setBlockKind(v as BlockKind))}
                >
                  {BLOCK_KINDS.filter(k => showBlockKind || k.value === 'paragraph' || k.value === 'figure').map((k) => (
                    <DropdownMenuRadioItem key={k.value} value={k.value} className="gap-2">
                      <span className="w-16 shrink-0 font-serif font-semibold">{k.short}</span>
                      <span className="min-w-0 whitespace-normal text-muted-foreground">{k.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {(showPortionMarking || portionMarking) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Portion marking: ${mark.name}.${markUnavailable ? ' Outside this deployment’s configured levels.' : ''} Change`}
                  title={markUnavailable ? 'Marking unavailable on this deployment' : 'Set portion marking'}
                  className={cn(
                    'shrink-0 rounded-sm font-serif text-serif-body font-semibold outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    mark.color
                  )}
                >
                  {mark.label}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-48">
                <DropdownMenuRadioGroup
                  value={portionMarking ?? ''}
                  onValueChange={(value) => {
                    if (value === '' || availablePortionMarks.some(m => m.value === value)) {
                      updateParagraph(index, { portionMarking: value ? value as PortionMarking : undefined });
                    }
                  }}
                >
                  <DropdownMenuRadioItem value="">Unmarked</DropdownMenuRadioItem>
                  {retainedMark && <DropdownMenuRadioItem value={portionMarking} disabled>
                    {mark.label}{markUnavailable ? ' · Unavailable on this deployment' : ''}
                  </DropdownMenuRadioItem>}
                  {availablePortionMarks.map((m) => (
                    <DropdownMenuRadioItem key={m.value} value={m.value} className="gap-2">
                      <span className={cn('w-12 shrink-0 font-serif font-semibold', m.color)}>{m.label}</span>
                      <span className="text-muted-foreground">{m.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="min-w-0 flex-1 font-serif text-serif-body">
            {figure && (
              <div className="mb-1 flex items-center gap-2 font-sans text-xs text-muted-foreground">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 transition-colors hover:bg-secondary/30 focus-within:ring-[3px] focus-within:ring-ring/50">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{figure.fileRef ? 'Replace image' : 'Choose image'}</span>
                  <input
                    type="file"
                    accept={businessFigure ? 'image/png,image/jpeg' : 'image/png,image/jpeg,application/pdf'}
                    aria-label={`Image for figure ${label || index + 1}`}
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      await runFileImport(async () => {
                        const original = useDocumentStore.getState().paragraphs[index];
                        if (!original) return;
                        const task = beginDocumentTask(original.figure ?? original);
                        const currentIndex = () => useDocumentStore.getState().paragraphs.findIndex(paragraph =>
                          paragraph === original || (!!original.figure && paragraph.figure === original.figure));
                        const ownsFigure = () => isCurrentDocumentTask(task) && currentIndex() >= 0;
                        e.currentTarget.value = '';
                        setFigureError('');
                        try {
                          await withAttachmentStaging(async () => {
                            if (!ownsFigure()) return;
                            if (businessFigure) {
                              if (file.size > 10 * 1024 * 1024) throw new Error('Business-letter images must be smaller than 10 MB.');
                              const extension = figureExtension(file.type, file.name);
                              if (extension === 'pdf') throw new Error('Business-letter figures use PNG or JPEG images.');
                              await inspectRasterImage(new Uint8Array(await file.arrayBuffer()), extension === 'jpg' ? 'image/jpeg' : 'image/png');
                              if (!ownsFigure()) return;
                            }
                            const { bytes, type, width, height } = await prepareFigureUpload(file);
                            if (businessFigure && type === 'application/pdf') throw new Error('Business-letter figures use PNG or JPEG images. Attach PDF pages as enclosures instead.');
                            if (!ownsFigure()) return;
                            const fileRef = await persistAttachment({ name: file.name, size: bytes.byteLength, type }, bytes);
                            const targetIndex = currentIndex();
                            if (!isCurrentDocumentTask(task) || targetIndex < 0) return;
                            updateParagraph(targetIndex, { figure: { ...original.figure, fileRef, name: file.name, type, width, height } });
                          });
                        } catch (error) {
                          if (isCurrentDocumentTask(task) && currentIndex() === index) setFigureError(error instanceof Error ? error.message : 'Cannot read this figure.');
                        }
                      });
                    }}
                  />
                </label>
                <span className="truncate">{figure.name ?? 'No image yet'}</span>
                <label className="flex items-center gap-1">
                  Graphic marking
                  <select aria-label="Graphic portion marking" value={graphicMark ?? ''}
                    aria-invalid={graphicMarkUnavailable || undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === '' || availablePortionMarks.some(m => m.value === value)) {
                        updateParagraph(index, { figure: { ...figure, portionMarking: value ? value as PortionMarking : undefined } });
                      }
                    }}>
                    <option value="">Same as caption</option>
                    {retainedGraphicMark && <option value={graphicMark} disabled>
                      ({graphicMark}){graphicMarkUnavailable ? ' · Unavailable on this deployment' : ''}
                    </option>}
                    {availablePortionMarks.map((mark) => <option key={mark.value} value={mark.value}>{mark.label}</option>)}
                  </select>
                </label>
                {figureError && <span role="alert" className="text-destructive">{figureError}</span>}
              </div>
            )}
            {figure && <label className="mb-2 block font-sans text-xs text-muted-foreground">Image alternative text
              <Input aria-label={`Alternative text for image ${index + 1}`} data-paragraph-field="figure-alt" maxLength={2_000} value={figure.altText ?? ''} onChange={event => updateParagraph(index, { figure: { ...figure, altText: event.target.value } })} placeholder="Describe the information conveyed by this image" />
            </label>}
            {bodyTable ? <BodyTableEditor table={bodyTable} index={index} autoFocus={autoFocus} onChange={table => updateParagraph(index, { bodyTable: table })} /> : <VariableChipEditor
              blockMode
              onTextSelectionChange={range => setTextSelection(range ? { range, owner: captureDocumentScope() } : null)}
              ariaLabel={`Paragraph ${index + 1}`}
              autoFocus={autoFocus}
              value={text}
              onChange={(t) => updateParagraph(index, { text: t })}
              placeholder={figure ? 'Figure title…' : ''}
              onEnterBlock={onEnter}
              onIndentBlock={disableIndent ? undefined : () => indentParagraph(index)}
              onOutdentBlock={disableIndent ? undefined : () => outdentParagraph(index)}
              onBackspaceAtStart={onBackspaceAtStart}
              onMoveBlock={onMove}
              onSplitPaste={onSplitPaste}
            />}
          </div>
        </div>

        {showBlockKind && tableKey && (
          <div className="my-2 space-y-2">
            {(footnotes ?? []).map((note, noteIndex) => (
              <div key={note.id} className="flex items-center gap-2">
                <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">Footnote {note.id}</span>
                <Input className="min-w-0 flex-1 min-h-11 sm:min-h-0" aria-label={`Table footnote ${note.id}`} data-table-footnote={noteIndex} value={note.text} onChange={(e) => updateParagraph(index, { tableFootnotes: footnotes!.map((n, j) => j === noteIndex ? { ...n, text: e.target.value } : n) })} />
                <Button variant="ghost" size="sm" className="min-h-11 min-w-11 shrink-0 sm:min-h-0 sm:min-w-0" aria-label={`Remove footnote ${note.id}`} onClick={() => useDocumentStore.getState().removeTableFootnote(index, noteIndex)}><Trash2 className="h-3 w-3" /></Button>
              </div>
            ))}
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-0" onClick={() => {
              let number = 1;
              while ((footnotes ?? []).some((n) => n.id === String(number))) number++;
              updateParagraph(index, { tableFootnotes: [...(footnotes ?? []), { id: String(number), text: '' }] });
            }}>Add table footnote</Button>
          </div>
        )}

        {/* Hover controls — kept out of the way until you reach for them.
            Order matches the prototype: + heading, nest, move, then the
            per-paragraph word count and delete. */}
        <div className="paragraph-actions mt-0.5 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {!showHeader && (
            <button
              type="button"
              onClick={() => setWantsHeader(true)}
              title="Add heading"
              className="paragraph-action-label h-6 rounded-md px-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              + Heading
            </button>
          )}
          {/* The eight tables MIL-STD-38784C fixes for an I-Type. A table is
              carried by the paragraph that introduces it, so it is attached
              here rather than being a block kind of its own -- the paragraph
              keeps its number and title and the table prints beneath. */}
          {showBlockKind && !bodyTable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={attachedTable ? `Table: ${attachedTable}. Change` : 'Attach a table'}
                  title="Attach a table"
                  className="paragraph-action-label h-6 rounded-md px-1.5 text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {attachedTable ?? '+ table'}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                <DropdownMenuRadioGroup
                  value={tableKey ?? 'none'}
                  onValueChange={(v) => {
                    if (v === 'none') {
                      updateParagraph(index, { tableKey: undefined });
                      return;
                    }
                    // Title the paragraph with the table's own heading when it
                    // has none: the template pairs the two, and an untitled
                    // table paragraph prints a bare number.
                    const name = tableSpec(v)?.name;
                    updateParagraph(index, header ? { tableKey: v } : { tableKey: v, header: name });
                    if (!header) setWantsHeader(true);
                  }}
                >
                  <DropdownMenuRadioItem value="none" className="text-muted-foreground">
                    No table
                  </DropdownMenuRadioItem>
                  {I_TYPE_TABLES.map((t) => (
                    <DropdownMenuRadioItem key={t.key} value={t.key}>
                      {t.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!disableIndent && (
            <>
              <IconTip label="Outdent (Shift+Tab)">
                <Button variant="ghost" size="icon" className="h-6 w-6" disabled={level === 0} onClick={() => outdentParagraph(index)}>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
              </IconTip>
              <IconTip label="Indent (Tab)">
                <Button variant="ghost" size="icon" className="h-6 w-6" disabled={!canIndent} onClick={() => indentParagraph(index)}>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </IconTip>
            </>
          )}
          <IconTip label="Move up (⌘↑)">
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onMove(-1)}>
              <ArrowUp className="h-3.5 w-3.5" />
            </Button>
          </IconTip>
          <IconTip label="Move down (⌘↓)">
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onMove(1)}>
              <ArrowDown className="h-3.5 w-3.5" />
            </Button>
          </IconTip>
          {allowDictation && paragraphId && !bodyTable && !figure && <ParagraphDictationButton paragraphId={paragraphId} index={index} />}
          <ParagraphCommentsButton paragraphId={paragraphId} index={index} selection={textSelection?.range} selectionOwner={textSelection?.owner} />
          <div className="flex-1" />
          <span className="mr-0.5 text-2xs text-muted-foreground tnum">{countWords(text)} w</span>
          <IconTip label="Delete paragraph">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-muted-foreground hover:text-destructive"
              onClick={() => {
                const total = useDocumentStore.getState().paragraphs.length;
                if (total <= 1) {
                  useDocumentStore.getState().clearParagraphs();
                } else {
                  removeParagraph(index);
                  requestFocus(Math.max(0, index - 1));
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </IconTip>
        </div>
      </div>
    </div>
  );
});

export function BlockParagraphsEditor() {
  const documentMode = useDocumentStore((s) => s.documentMode);
  const docType = useDocumentStore((s) => s.docType);
  const documentCategory = useDocumentStore(s => s.documentCategory);
  const editorLayout = useUIStore((s) => s.editorLayout);
  const subject = useDocumentStore((s) => s.formData.subject);
  const setField = useDocumentStore((s) => s.setField);
  const validationVisible = useUIStore((s) => s.validationVisible);
  const classLevel = useDocumentStore((s) => s.formData.classLevel);
  const paragraphs = useDocumentStore((s) => s.paragraphs);
  const addParagraph = useDocumentStore((s) => s.addParagraph);
  const reorderParagraphs = useDocumentStore((s) => s.reorderParagraphs);

  const snippets = useSnippetsStore((s) => s.snippets);
  const addSnippet = useSnippetsStore((s) => s.addSnippet);
  const deleteSnippet = useSnippetsStore((s) => s.deleteSnippet);
  const [clausesOpen, setClausesOpen] = useState(false);

  // Which block to focus next (after add / merge / move). A plain index; the row
  // whose index matches autofocuses its editor on mount.
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const requestFocus = useCallback((i: number) => setFocusIndex(i), []);

  // Insert a saved clause as a new top-level paragraph at the end, then focus it.
  const insertClause = useCallback(
    (text: string) => {
      const count = useDocumentStore.getState().paragraphs.length;
      addParagraph(text, 0, count - 1);
      requestFocus(count);
      setClausesOpen(false);
    },
    [addParagraph, requestFocus]
  );

  // Save the last non-empty paragraph as a reusable clause (auto-named).
  const lastNonEmpty = useMemo(
    () => [...paragraphs].reverse().find((p) => p.text.trim())?.text ?? '',
    [paragraphs]
  );

  const showPortionMarking = !!classLevel && classLevel !== 'unclassified';
  const { allowedLevels, status: policyStatus } = useClassificationPolicy();
  const availablePortionMarks = useMemo(() => PORTION_MARKS.filter(mark => isPortionMarkingAllowed(mark.value, allowedLevels)), [allowedLevels]);
  const allowDictation = useMemo(() => documentCategory === 'correspondence'
    && !['i_type', 'technical_volume', 'tm_ietm_front_matter', 'sl3', 'sl4'].includes(docType)
    && deriveOverallClassLevel(classLevel, paragraphs) === 'unclassified', [documentCategory, docType, classLevel, paragraphs]);
  // Only a technical publication has callouts and steps.
  const showBlockKind = docType === 'i_type';
  const allowBusinessFigure = docType === 'business_letter' && documentMode === 'custom';
  const config = DOC_TYPE_CONFIG[docType] || DOC_TYPE_CONFIG.naval_letter;
  // Only hide this shortcut when a visible heading edits the same subject field.
  const subjectInHeading = getEditorSections(config, docType).some((section) =>
    ['addressing', 'executive', 'joint_memo', 'staff-paper'].includes(section.id));
  const hideBodySubject = editorLayout === 'scroll' && subjectInHeading;
  const disableNumbered = documentMode === 'compliant' && !config.compliance.numberedParagraphs;

  const labels = useMemo(() => calculateLabels(paragraphs), [paragraphs]);
  const totalWords = useMemo(() => paragraphs.reduce((sum, p) => sum + countWords(p.text), 0), [paragraphs]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const from = parseInt(String(active.id).replace('block-', ''), 10);
      const to = parseInt(String(over.id).replace('block-', ''), 10);
      reorderParagraphs(from, to);
    }
  };

  return (
    <Accordion type="single" collapsible defaultValue="paragraphs">
      <AccordionItem value="paragraphs">
        <AccordionTrigger>
          <div className="flex items-center gap-2">
            <span>Paragraphs</span>
            <HelpTip>
              <p className="mb-1 font-medium">Block editor</p>
              <p className="text-xs">Paragraphs flow like the printed letter, auto-numbered per SECNAV M-5216.5.</p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs">
                <li><strong>⏎</strong> new paragraph · <strong>⇥ / ⇧⇥</strong> indent / outdent</li>
                <li><strong>⌫</strong> at the start merges into the one above</li>
                <li><strong>⌘↑ / ⌘↓</strong> move · drag the handle to reorder</li>
                <li><strong>@</strong> inserts a variable · <strong>⌘B / I / U</strong> formats</li>
              </ul>
            </HelpTip>
          </div>
        </AccordionTrigger>
        <AccordionContent>
      {docType !== 'i_type' && <div hidden={hideBodySubject} className="workspace-subject mb-4 space-y-2">
        <Label htmlFor="body-subject" className="text-xs">{docType.includes('endorsement') ? "Subject (basic letter's subject)" : 'Subject'}</Label>
        <InputWithVariables id="body-subject" value={subject ?? ''} onValueChange={(value) => setField('subject', value)} aria-invalid={validationVisible && unfilled(subject) ? true : undefined} placeholder="Enter the printed subject" className="uppercase text-xs" />
      </div>}
      <div className="mb-3 border-b border-border" />
      {disableNumbered && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div>
            <span className="font-medium">Per {config.regulations.ref}:</span>{' '}
            {docType === 'business_letter'
              ? 'Business letters do not use numbered paragraphs. Use 0.5" paragraph indentation instead.'
              : "Endorsements continue the basic letter's paragraph sequence and do not restart numbering."}
          </div>
        </div>
      )}

      <WordSourceNotice />
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={paragraphs.map((_, i) => `block-${i}`)} strategy={verticalListSortingStrategy}>
          {paragraphs.map((p, i) => (
            <BlockRow
              key={p.id ?? `block-${i}`}
              paragraphId={p.id}
              index={i}
              level={p.level}
              text={p.text}
              header={p.header}
              portionMarking={p.portionMarking}
              label={disableNumbered ? '' : labels[i]}
              autoFocus={focusIndex === i}
              showPortionMarking={showPortionMarking}
              availablePortionMarks={availablePortionMarks}
              allowedLevels={allowedLevels}
              markingPolicyReady={policyStatus === 'ready'}
              showBlockKind={showBlockKind}
              allowBusinessFigure={allowBusinessFigure}
            allowDictation={allowDictation}
              callout={p.callout}
              procedure={p.procedure}
              appendix={p.appendix}
              figure={p.figure}
              bodyTable={p.bodyTable}
              tableKey={p.tableKey}
              disableIndent={disableNumbered || !!p.bodyTable || p.figure?.placement === 'body'}
              canIndent={canIndentAt(paragraphs, i)}
              requestFocus={requestFocus}
            />
          ))}
        </SortableContext>
      </DndContext>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-xs font-normal"
          id="add-body-paragraph"
          onClick={() => {
            addParagraph('', 0, paragraphs.length - 1);
            requestFocus(paragraphs.length);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Add paragraph
        </Button>

        <Button variant="ghost" size="sm" className="text-xs font-normal" onClick={() => { useDocumentStore.getState().addBodyTable();requestFocus(paragraphs.length); }}>
          <Plus className="mr-1.5 h-4 w-4" />Add table
        </Button>

        {/* Reusable clause library — insert a saved clause or save one. */}
        <Popover open={clausesOpen} onOpenChange={setClausesOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="text-xs font-normal text-muted-foreground">
              <Library className="mr-1.5 h-4 w-4" />
              Clause library
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
            <div className="border-b border-border px-3 py-2 text-2xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              Insert a clause
            </div>
            <ul className="max-h-64 overflow-y-auto p-1">
              {snippets.length === 0 ? (
                <li className="px-2 py-3 text-center text-xs text-muted-foreground">No clauses saved yet.</li>
              ) : (
                snippets.map((sn) => (
                  <li key={sn.id} className="group flex items-start gap-1 rounded-md hover:bg-muted/60">
                    <button
                      type="button"
                      onClick={() => insertClause(sn.text)}
                      className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <span title={sn.name} className="block truncate text-sm text-foreground">{sn.name}</span>
                      <span className="block truncate text-2xs text-muted-foreground">{sn.text}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSnippet(sn.id)}
                      aria-label={`Delete clause ${sn.name}`}
                      className="shrink-0 inline-flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded text-muted-foreground opacity-0 [@media(hover:none)]:opacity-100 outline-none transition-opacity hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))
              )}
            </ul>
            <div className="border-t border-border p-1">
              <button
                type="button"
                disabled={!lastNonEmpty}
                onClick={() => {
                  // compressedLocalStorage rethrows on quota; zustand applies the
                  // add in memory before the write, so warn instead of throwing to
                  // the ErrorBoundary. Still close the popover either way.
                  try {
                    addSnippet('', lastNonEmpty);
                  } catch (err) {
                    console.error('Failed to save clause (storage may be full)', err);
                    showAppAlert({
                      title: "Couldn't save this clause",
                      message:
                        "Your browser's local storage is full. Delete a few documents or clauses, then try again.",
                    });
                  }
                  setClausesOpen(false);
                }}
                className="w-full rounded-md px-2 py-1.5 text-left text-sm text-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-40 disabled:hover:bg-transparent"
              >
                Save last paragraph as a clause
              </button>
            </div>
          </PopoverContent>
        </Popover>

      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-[11px] text-muted-foreground">
        <span>Enter adds a paragraph · Shift+Enter breaks the line · Tab indents · Esc then Tab moves on · @ inserts a variable</span>
        <span className="tnum">
          {paragraphs.length} {paragraphs.length === 1 ? 'paragraph' : 'paragraphs'} · {totalWords} words
        </span>
      </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
