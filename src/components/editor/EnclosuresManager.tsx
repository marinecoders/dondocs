import { inspectAssemblyPdf, pdfImageCopyNotice } from '@/services/pdf/assemblyPdf';
import { captureDocumentTarget, isCurrentDocumentTarget } from '@/stores/documentsStore';
import { beginDocumentTask, isCurrentDocumentTask } from '@/lib/documentTask';
import { useCallback, useState } from 'react';
import { runFileImport } from '@/lib/fileImports';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, } from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Trash2, Upload, FileText, X, AlertTriangle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { partitionFiles, rejectedFilesMessage, isPdfFile } from '@/lib/fileFilter';
import { showAppAlert, showAppConfirm } from '@/stores/alertStore';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { HelpTip } from '@/components/ui/help-tip';
import { enclosureResource, useDocumentStore } from '@/stores/documentStore';
import { withAttachmentStaging, persistAttachment } from '@/lib/attachments';
import { formatFileSize } from '@/lib/utils';
import type { Enclosure, EnclosurePageStyle } from '@/types/document';
import { DOC_TYPE_CONFIG } from '@/types/document';
import { EnclosureMarkingField } from './EnclosureMarkingField';
import { CUI_TRANSMITTAL_NOTE, CUI_TRANSMITTAL_SOURCE } from '@/lib/enclosureMarkings';

interface SortableEnclosureProps {
  enclosure: Enclosure;
  index: number;
  onUpdateTitle: (title: string) => void;
  onAttachFile: (file: File) => void;
  onRemoveFile: () => void;
  onRemove: () => void;
  onUpdatePageStyle: (style: EnclosurePageStyle) => void;
  onUpdateCoverPage: (hasCoverPage: boolean) => void;
  onUpdateCoverDescription: (description: string) => void;
  onUpdateMarking: (marking: Enclosure['marking']) => void;
}

function SortableEnclosure({
  enclosure,
  index,
  onUpdateTitle,
  onAttachFile,
  onRemoveFile,
  onRemove,
  onUpdatePageStyle,
  onUpdateCoverPage,
  onUpdateCoverDescription,
  onUpdateMarking,
}: SortableEnclosureProps) {
  const isPublication = useDocumentStore((state) => state.docType === 'i_type');
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: `encl-${index}` });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (isPdfFile(file)) {
      onAttachFile(file);
    } else {
      showAppAlert({ title: 'PDF files only', message: rejectedFilesMessage([file], 'PDF') });
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-card border border-border rounded-lg p-3 editor-list-row ${
        isDragging ? 'opacity-50 shadow-lg' : ''
      }`}
    >
      <div className="flex items-start gap-2">
        {/* Drag handle */}
        <button
          type="button"
          aria-label={`Drag to reorder enclosure ${index + 1}`}
          {...attributes}
          {...listeners}
          className="mt-2 cursor-grab touch-none rounded-sm text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        {/* Number badge */}
        <Badge variant="secondary" className="mt-2 min-w-[32px] justify-center tnum">
          ({index + 1})
        </Badge>

        {/* Content */}
        <div className="flex-1 space-y-2">
          <Input
            id={`enclosure-title-${index}`}
            value={enclosure.title}
            onChange={(e) => onUpdateTitle(e.target.value)}
            placeholder="Enclosure title…"
            aria-label={`Enclosure (${index + 1}) title`}
          />

          <EnclosureMarkingField index={index} marking={enclosure.marking} onChange={onUpdateMarking} />

          {/* PDF attachment section */}
          {enclosure.file ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 p-2 bg-secondary/30 rounded text-sm">
                <FileText className="h-4 w-4 text-primary shrink-0" />
                <span className="flex-1 min-w-0 truncate">{enclosure.file.name}</span>
                <span className="text-muted-foreground shrink-0 whitespace-nowrap">
                  {formatFileSize(enclosure.file.size)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onRemoveFile}
                  aria-label={`Remove attached PDF from enclosure ${index + 1}`}
                  className="h-6 w-6 p-0 shrink-0"
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor={`enclosure-page-style-${index}`} className="text-xs text-muted-foreground whitespace-nowrap">Page Style:</Label>
                <Select
                  value={enclosure.pageStyle || 'border'}
                  onValueChange={(v) => onUpdatePageStyle(v as EnclosurePageStyle)}
                >
                  <SelectTrigger id={`enclosure-page-style-${index}`} aria-label={`Enclosure (${index + 1}) page style`} className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="border">{isPublication ? 'Fit with Border' : '85% with Border'}</SelectItem>
                    <SelectItem value="fullpage">{isPublication ? 'Full Page (Reserve Margins)' : 'Full Page (No Margins)'}</SelectItem>
                    <SelectItem value="fit">Fit to Margins</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <label className="focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 flex items-center gap-2 p-2 border border-dashed border-border rounded cursor-pointer hover:bg-secondary/30 transition-colors">
              <Upload className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Attach PDF (optional)</span>
              <input
                type="file" aria-label="Upload enclosure PDFs"
                accept=".pdf"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          )}

          {(!isPublication || enclosure.hasCoverPage) && <div className="flex items-center gap-2 pt-1">
            <Checkbox
              id={`cover-${index}`}
              checked={enclosure.hasCoverPage || false}
              onCheckedChange={(checked) => onUpdateCoverPage(checked === true)}
            />
            <Label htmlFor={`cover-${index}`} className="text-xs text-muted-foreground cursor-pointer">
              {isPublication ? 'Added cover page (remove for I-Type export)' : enclosure.file ? 'Add cover page before PDF' : 'Add placeholder / cover page'}
            </Label>
          </div>}
          {enclosure.hasCoverPage && (
            <Textarea
              placeholder="Optional description for page…"
              value={enclosure.coverPageDescription || ''}
              onChange={(e) => onUpdateCoverDescription(e.target.value)}
              aria-label={`Enclosure (${index + 1}) cover page description`}
              className="text-xs min-h-[60px]"
            />
          )}
        </div>

        {/* Remove button */}
        <Button
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={`Remove enclosure ${index + 1}`}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function EnclosuresManager() {
  const {
    documentMode,
    docType,
    enclosures,
    formData,
    setField,
    addEnclosure,
    updateEnclosure,
    removeEnclosure,
    reorderEnclosures,
  } = useDocumentStore();

  // Get compliance settings
  const config = DOC_TYPE_CONFIG[docType] || DOC_TYPE_CONFIG.naval_letter;
  const isCompliantMode = documentMode === 'compliant';
  const businessLetter = docType === 'business_letter';
  const enclosuresNotAllowed = isCompliantMode && !config.compliance.allowEnclosures;

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = parseInt(String(active.id).replace('encl-', ''));
      const newIndex = parseInt(String(over.id).replace('encl-', ''));
      reorderEnclosures(oldIndex, newIndex);
    }
  };

  const handleAttachFile = useCallback((index: number, file: File) => runFileImport(async () => {
    const original = useDocumentStore.getState().enclosures[index];
    if (!original) return;
    const resource = enclosureResource(original);
    const task = beginDocumentTask(resource);
    const currentIndex = () => useDocumentStore.getState().enclosures.findIndex(enclosure => enclosureResource(enclosure) === resource);
    const ownsEnclosure = () => isCurrentDocumentTask(task) && currentIndex() >= 0;
    try {
      const data = await file.arrayBuffer();
      if (!ownsEnclosure()) return;
      const inspection = await inspectAssemblyPdf(data);
      if (!ownsEnclosure()) return;
      if (inspection.pageImages && !await showAppConfirm({ title: 'Include PDF pages as images?', message: pdfImageCopyNotice(inspection.imageCopyReason), confirmLabel: 'Include page images' })) return;
      if (!ownsEnclosure()) return;
      await withAttachmentStaging(async () => {
        if (!ownsEnclosure()) return;
        const fileRef = await persistAttachment({ name: file.name, size: file.size, type: file.type }, data);
        if (!ownsEnclosure()) return;
        updateEnclosure(currentIndex(), { file: { name: file.name, size: file.size, data }, fileRef });
      });
    } catch (error) {
      if (!ownsEnclosure()) return;
      showAppAlert({ title: 'Could not attach PDF', message: error instanceof Error ? error.message : 'Try the file again.' });
    }
  }), [updateEnclosure]);

  // Confirm before dropping an enclosure that holds anything — a title or an
  // attached PDF (the latter is real uploaded data). A blank row still deletes
  // in one click.
  const handleRemoveEnclosure = useCallback(async (index: number, encl: Enclosure) => {
    const target = captureDocumentTarget();
    const resource = enclosureResource(encl);
    const hasContent = (encl.title ?? '').trim() !== '' || !!encl.file;
    if (hasContent) {
      const confirmed = await showAppConfirm({
        title: 'Remove enclosure?',
        message: encl.file
          ? `Enclosure (${index + 1}) and its attached PDF “${encl.file.name}” will be removed.`
          : `Enclosure (${index + 1}) will be removed.`,
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (!confirmed) return;
    }
    if (!isCurrentDocumentTarget(target)) return;
    const currentIndex = useDocumentStore.getState().enclosures.findIndex(enclosure => enclosureResource(enclosure) === resource);
    if (currentIndex < 0) return;
    beginDocumentTask(resource);
    removeEnclosure(currentIndex);
  }, [removeEnclosure]);

  // Detaching a PDF discards the uploaded bytes — always confirm.
  const handleRemoveFile = useCallback(async (index: number, encl: Enclosure) => {
    const target = captureDocumentTarget();
    const resource = enclosureResource(encl);
    if (encl.file) {
      const confirmed = await showAppConfirm({
        title: 'Remove attached PDF?',
        message: `“${encl.file.name}” will be detached from enclosure (${index + 1}).`,
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (!confirmed) return;
    }
    if (!isCurrentDocumentTarget(target)) return;
    const currentIndex = useDocumentStore.getState().enclosures.findIndex(enclosure => enclosureResource(enclosure) === resource);
    if (currentIndex < 0) return;
    beginDocumentTask(resource);
    updateEnclosure(currentIndex, { file: undefined, fileRef: undefined });
  }, [updateEnclosure]);

  const handleUploadNewEnclosure = useCallback((file: File) => runFileImport(async () => {
    const task = beginDocumentTask({});
    try {
      const title = file.name.replace(/\.pdf$/i, '');
      const data = await file.arrayBuffer();
      if (!isCurrentDocumentTask(task)) return;
      const inspection = await inspectAssemblyPdf(data);
      if (!isCurrentDocumentTask(task)) return;
      if (inspection.pageImages && !await showAppConfirm({ title: 'Include PDF pages as images?', message: pdfImageCopyNotice(inspection.imageCopyReason), confirmLabel: 'Include page images' })) return;
      if (!isCurrentDocumentTask(task)) return;
      await withAttachmentStaging(async () => {
        if (!isCurrentDocumentTask(task)) return;
        const fileRef = await persistAttachment({ name: file.name, size: file.size, type: file.type }, data);
        if (isCurrentDocumentTask(task)) addEnclosure(title, { name: file.name, size: file.size, data }, fileRef);
      });
    } catch (error) {
      if (!isCurrentDocumentTask(task)) return;
      showAppAlert({ title: 'Could not attach PDF', message: error instanceof Error ? error.message : 'Try the file again.' });
    }
  }), [addEnclosure]);

  // Drag and drop state
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const { accepted, rejected } = partitionFiles(Array.from(e.dataTransfer.files), isPdfFile);
    accepted.forEach((file) => {
      handleUploadNewEnclosure(file);
    });
    if (rejected.length > 0) {
      showAppAlert({ title: 'PDF files only', message: rejectedFilesMessage(rejected, 'PDF') });
    }
  }, [handleUploadNewEnclosure]);

  return (
    <Accordion data-tour="enclosures" type="single" collapsible>
      <AccordionItem value="enclosures">
        <AccordionTrigger>
          <span className="flex items-center gap-2">
            <span className={enclosuresNotAllowed ? 'text-muted-foreground' : ''}>Enclosures</span>
            <Badge variant="secondary" className="min-w-[28px] justify-center tnum">
              {enclosures.length}
            </Badge>
            {enclosuresNotAllowed && (
              <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
                <Info className="h-3 w-3" />
                Not used by this document type
              </span>
            )}
            <HelpTip>
              <p className="font-medium mb-1">PDF Attachment Feature</p>
              <p className="text-xs">
                Attach PDF files to enclosures to merge them into your final document.
                Each attached PDF will be appended after the main letter in order.
              </p>
              <ul className="text-xs mt-2 space-y-1 list-disc list-inside">
                <li><strong>Page Style:</strong> Control how PDFs appear (bordered, full page, or fit to margins)</li>
                <li><strong>Cover Page:</strong> Add a title/placeholder page before the PDF</li>
                <li><strong>Hyperlinks:</strong> Enable clickable links from "Encl (1)" to jump directly to that enclosure</li>
              </ul>
            </HelpTip>
          </span>
        </AccordionTrigger>
        <AccordionContent>
          <div className="pt-2">
            {/* Compliance restriction notice */}
            {enclosuresNotAllowed && (
              <div className="flex items-start gap-2 p-3 mb-3 bg-warning/10 border border-warning/30 rounded-lg text-sm">
                <AlertTriangle className="h-4 w-4 text-warning mt-0.5 flex-shrink-0" />
                <div className="text-warning">
                  <span className="font-medium">Per {config.regulations.ref}:</span>{' '}
                  This document type does not include formal enclosure listings. Enclosures should be mentioned within the body text instead.
                  {enclosures.length > 0 && (
                    <span className="block mt-1 text-xs">Your {enclosures.length} enclosure{enclosures.length !== 1 ? 's are' : ' is'} preserved and will reappear when you switch to a document type that uses them.</span>
                  )}
                </div>
              </div>
            )}

            <div className={enclosuresNotAllowed ? 'opacity-50 pointer-events-none select-none' : ''}>
              {businessLetter && <div className="space-y-3 mb-3 pb-3 border-b border-border">
                <div className="space-y-2">
                  <Label htmlFor="businessSeparateMailing">Separate mailing</Label>
                  <Input id="businessSeparateMailing" value={formData.businessSeparateMailing ?? ''}
                    onChange={event => setField('businessSeparateMailing', event.target.value)} />
                  <p className="text-xs text-muted-foreground">Briefly describe material sent separately. This adds a notation to the letter.</p>
                </div>
                {enclosures.length > 0 && <div className="flex items-center gap-2">
                  <Checkbox id="businessEnclosuresCountOnly" checked={formData.businessEnclosuresCountOnly ?? false}
                    onCheckedChange={checked => setField('businessEnclosuresCountOnly', checked === true)} />
                  <Label htmlFor="businessEnclosuresCountOnly" className="text-sm font-normal cursor-pointer">List the enclosure count only</Label>
                </div>}
              </div>}
              {/* Hyperlinks toggle — simplified to a single line; the full
                  explanation lives in the help tip. */}
              {enclosures.length > 0 && (
                <div className="flex items-center gap-2 mb-3 pb-3 border-b border-border">
                  <Checkbox
                    id="includeEnclosureHyperlinks"
                    checked={formData.includeHyperlinks || false}
                    onCheckedChange={(checked) => setField('includeHyperlinks', !!checked)}
                  />
                  <Label htmlFor="includeEnclosureHyperlinks" className="text-sm font-normal cursor-pointer">
                    Include hyperlinks in PDF
                  </Label>
                  <HelpTip>
                    <p className="text-xs">
                      When enabled, clicking “Encl (1)” in the letter jumps directly to that
                      enclosure’s pages. Great for lengthy annexes or SOPs.
                    </p>
                  </HelpTip>
                </div>
              )}

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={enclosures.map((_, i) => `encl-${i}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {enclosures.map((encl, index) => (
                    <SortableEnclosure
                      key={`encl-${index}`}
                      enclosure={encl}
                      index={index}
                      onUpdateTitle={(title) => updateEnclosure(index, { title })}
                      onAttachFile={(file) => handleAttachFile(index, file)}
                      onRemoveFile={() => handleRemoveFile(index, encl)}
                      onRemove={() => handleRemoveEnclosure(index, encl)}
                      onUpdatePageStyle={(pageStyle) => updateEnclosure(index, { pageStyle })}
                      onUpdateCoverPage={(hasCoverPage) => updateEnclosure(index, { hasCoverPage })}
                      onUpdateCoverDescription={(coverPageDescription) => updateEnclosure(index, { coverPageDescription })}
                      onUpdateMarking={(marking) => updateEnclosure(index, { marking })}
                    />
                  ))}
                </SortableContext>
              </DndContext>

              {formData.classLevel === 'cui' && (enclosures.length > 0 || formData.cuiTransmittalNote) && <div className="my-3 space-y-2 rounded-md border border-border p-3">
                <div className="flex items-start gap-2">
                  <Checkbox id="cuiTransmittalNote" checked={formData.cuiTransmittalNote === true}
                    onCheckedChange={checked => setField('cuiTransmittalNote', checked === true)} />
                  <Label htmlFor="cuiTransmittalNote" className="text-xs leading-relaxed">I have confirmed that this letter contains no CUI apart from its enclosures. Include the transmittal note.</Label>
                </div>
                <p className="text-xs text-muted-foreground">{CUI_TRANSMITTAL_NOTE}</p>
                <a href={CUI_TRANSMITTAL_SOURCE} target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline">Transmittal marking guidance (32 CFR 2002.20(j))</a>
              </div>}

              {enclosures.length === 0 && (
                <p className="mt-1 mb-2 text-sm text-muted-foreground">
                  No enclosures yet. Add one, then attach its PDF.
                </p>
              )}

              <div className="space-y-density-4 mt-[var(--density-space-3)]">
                <Button
                  data-tour="enclosure-add"
                  variant="outline"
                  onClick={() => addEnclosure('')}
                  className="w-full"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add enclosure
                </Button>

                {/* Drop zone for PDFs */}
                <label
                  data-tour="enclosure-attach"
                  className={`focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 flex flex-col items-center justify-center gap-2 px-density-4 py-[var(--density-space-6)] border-2 border-dashed rounded-lg cursor-pointer transition-colors ${
                    isDraggingOver
                      ? 'border-primary bg-primary/10'
                      : 'border-border hover:border-primary/50 hover:bg-secondary/30'
                  }`}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                >
                  <Upload className={`h-6 w-6 ${isDraggingOver ? 'text-primary' : 'text-muted-foreground'}`} />
                  <span className={`text-sm ${isDraggingOver ? 'text-primary font-medium' : 'text-muted-foreground'}`}>
                    {isDraggingOver ? 'Drop PDF here' : 'Drag & drop PDF or click to browse'}
                  </span>
                  <input
                    type="file" aria-label="Upload enclosure PDFs"
                    accept=".pdf"
                    multiple
                    onChange={(e) => {
                      const { accepted, rejected } = partitionFiles(Array.from(e.target.files || []), isPdfFile);
                      accepted.forEach((file) => handleUploadNewEnclosure(file));
                      if (rejected.length > 0) {
                        showAppAlert({ title: 'PDF files only', message: rejectedFilesMessage(rejected, 'PDF') });
                      }
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
