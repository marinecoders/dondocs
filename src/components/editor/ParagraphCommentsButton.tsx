import type { PlainEditorSelection } from '@/lib/editorTextSelection';
import { captureTextRange, type SelectedTextRange } from '@/lib/reviewTextRanges';
import { useId, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDocumentStore } from '@/stores/documentStore';
import { captureDocumentScope, isCurrentDocumentScope, useDocumentsStore, type DocumentScope } from '@/stores/documentsStore';
import { paragraphCommentContext, supportsReviewComments } from '@/lib/reviewCommentTargets';
import { COMMENT_LIMITS } from '@/lib/reviewComments';
import { paragraphIdSchema } from '@/lib/paragraphIdentity';
import { CommentsDialog } from './DocumentComments';

const selectionHelp = 'Select text in one plain paragraph. For formatted text, variables, headings, or structured blocks, use a paragraph comment.';
const longParagraphHelp = 'This paragraph is too long for a selection or paragraph comment. Use a whole-document comment.';

export function ParagraphCommentsButton({ paragraphId, index, selection, selectionOwner }: { paragraphId: string | undefined; index: number; selection?: PlainEditorSelection | null; selectionOwner?: DocumentScope | null }) {
  const paragraph = useDocumentStore(state => state.paragraphs[index]);
  const comments = useDocumentStore(state => state.reviewComments);
  const docType = useDocumentStore(state => state.docType);
  const category = useDocumentStore(state => state.documentCategory);
  useDocumentsStore(current => current.currentId);
  useDocumentsStore(current => current.activationEpoch);
  const selectionHelpId = useId();
  const [comment, setComment] = useState<{ owner: DocumentScope; paragraphId: string; range?: SelectedTextRange } | null>(null);
  if (!supportsReviewComments({ docType, documentCategory: category, formData: {} })) return null;
  const paragraphContextTooLong = !!paragraph && paragraphCommentContext(paragraph).length > COMMENT_LIMITS.context;
  const available = !!paragraph && paragraph.id === paragraphId && paragraphIdSchema.safeParse(paragraphId).success
    && !paragraphContextTooLong;
  const captureSelection = () => {
    if (!paragraphId || !selection || !isCurrentDocumentScope(selectionOwner ?? null)) return null;
    const document = useDocumentStore.getState();
    const target = document.paragraphs[index];
    if (target?.id !== paragraphId || target.text !== selection.context) return null;
    return captureTextRange(document, paragraphId, selection.start, selection.end);
  };
  const openComment = (launcher: HTMLButtonElement, id: string, range?: SelectedTextRange) => {
    const owner = captureDocumentScope();
    if (!owner) return;
    launcher.focus({ preventScroll: true });
    setComment({ owner, paragraphId: id, range });
  };
  const selectionAvailable = !!captureSelection();
  const selectionDescription = paragraphContextTooLong ? longParagraphHelp : selectionHelp;
  const count = comments?.threads.filter(thread => !thread.resolved && (thread.anchor.kind === 'paragraph' || thread.anchor.kind === 'range') && (thread.anchor.kind === 'range' ? thread.anchor.tracking?.paragraphId ?? thread.anchor.paragraphId : thread.anchor.paragraphId) === paragraphId).length ?? 0;
  return <>
    <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-1 text-xs" disabled={!available}
      title={!available ? 'Paragraph comments support up to 20,000 characters. Use a whole-document comment for longer paragraphs.' : undefined}
      aria-label={`Comment on paragraph ${index + 1}`} onClick={event => {
        if (available && paragraphId && useDocumentStore.getState().paragraphs[index] === paragraph) openComment(event.currentTarget, paragraphId);
      }}>
      <MessageSquare className="h-3.5 w-3.5" />Comment{count ? ` (${count})` : ''}
    </Button>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="sm"
          className="min-h-11 gap-1 px-1 text-xs aria-disabled:opacity-50 aria-disabled:hover:bg-transparent sm:min-h-6"
          aria-disabled={!selectionAvailable}
          aria-describedby={!selectionAvailable ? selectionHelpId : undefined}
          aria-label={`Comment on selection in paragraph ${index + 1}`}
          onMouseDown={event => { if (selectionAvailable) event.preventDefault(); }}
          onClick={event => {
            const anchor = captureSelection();
            if (anchor) openComment(event.currentTarget, anchor.paragraphId, anchor);
          }}>Comment on selection</Button>
      </TooltipTrigger>
      {!selectionAvailable && <TooltipContent>{selectionDescription}</TooltipContent>}
    </Tooltip>
    {!selectionAvailable && <span id={selectionHelpId} className="sr-only">{selectionDescription}</span>}
    {comment && isCurrentDocumentScope(comment.owner) && <CommentsDialog initialRange={comment.range} initialParagraphId={comment.paragraphId} onClose={() => setComment(null)} />}
  </>;
}
