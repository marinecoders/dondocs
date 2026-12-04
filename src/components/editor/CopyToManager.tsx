import { Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { HelpTip } from '@/components/ui/help-tip';
import { useDocumentStore } from '@/stores/documentStore';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

import { wordCopyToPageTypes } from '@/lib/correspondencePageBreaks';

export function CopyToManager() {
  const { docType, copyTos, addCopyTo, updateCopyTo, removeCopyTo, formData, setField } = useDocumentStore();

  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="copyto">
        <AccordionTrigger>
          <span className="flex items-center gap-2">
            Copy To
            <Badge variant="secondary" className="min-w-[28px] justify-center tnum">
              {copyTos.length}
            </Badge>
            <HelpTip>
              <p className="font-medium mb-1">Copy To</p>
              <p className="text-xs">
                List information addressees who receive a copy of this correspondence for awareness only. Appears at the bottom of the document after the signature block.
              </p>
              <ul className="text-xs mt-2 space-y-1 list-disc list-inside">
                <li><strong>Format:</strong> Use full command name or abbreviation</li>
                <li><strong>Order:</strong> List recipients by seniority or as directed</li>
              </ul>
            </HelpTip>
          </span>
        </AccordionTrigger>
        <AccordionContent>
          <div className="pt-2 editor-recipient-list">
            {wordCopyToPageTypes.has(docType) && copyTos.some(recipient => recipient.text.trim()) && (
              <div className="flex items-center gap-2 py-2">
                <Checkbox id="wordCopyToNewPage" checked={!!formData.wordCopyToNewPage}
                  onCheckedChange={checked => setField('wordCopyToNewPage', checked === true)} />
                <Label htmlFor="wordCopyToNewPage">Start Copy To on the next Word page</Label>
              </div>
            )}
            {copyTos.length === 0 && (
              <p className="text-xs text-muted-foreground">None added.</p>
            )}
            {copyTos.map((ct, index) => (
              <div key={index} className="editor-recipient-row flex items-center gap-2 border-b border-border py-1">
                <Input
                  id={`copyto-recipient-${index + 1}`}
                  value={ct.text}
                  onChange={(e) => updateCopyTo(index, e.target.value)}
                  placeholder="Recipient…"
                  aria-label={`Copy-to recipient ${index + 1}`}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => removeCopyTo(index)}
                  aria-label={`Remove copy-to recipient ${index + 1}`}
                  className="h-11 w-11 sm:h-9 sm:w-9 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}

            <Button
              id="copyto-add"
              variant="ghost"
              size="sm"
              className="mt-2 text-xs font-normal"
              onClick={() => addCopyTo('')}
            >
              <Plus className="h-4 w-4 mr-2" />
              Add recipient
            </Button>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
