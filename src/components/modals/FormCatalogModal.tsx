import referenceEditions from '@/data/packageReferenceEditions.json';
import { FormCatalogStatus } from '@/components/editor/FormCatalogStatus';
import { formAssetUrl } from '@/lib/releasePaths';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Search, Star } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { fuzzyMatch } from '@/lib/fuzzyMatch';
import { splitFormName, useFormCatalog } from '@/services/formCatalog';
import { useFormStore } from '@/stores/formStore';
import type { FormType } from '@/types/document';

const formCardActionClass =
  'flex h-full w-full min-w-0 flex-col gap-2.5 rounded-lg p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

function FormCardCover({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className="flex h-28 w-full items-center justify-center rounded-md bg-muted/60 p-2 sm:h-32" aria-hidden>
      {failed ? (
        <FileText className="size-8 text-muted-foreground" />
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full max-w-full object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function FormCardLabel({ number, title }: { number: string; title: string }) {
  return (
    <span className="block w-full wrap-anywhere">
      {number && <span className="block text-2xs text-muted-foreground">{number}</span>}
      <span className="mt-0.5 block text-sm font-medium leading-snug">{title}</span>
    </span>
  );
}

/**
 * Published forms with source thumbnails, category filters and favorites.
 */
export function FormCatalogModal({
  open,
  onOpenChange,
  onSelect,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (formType: FormType) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const catalog = useFormCatalog();
  const favoriteForms = useFormStore((s) => s.favoriteForms);
  const favorites = useMemo(() => new Set(favoriteForms), [favoriteForms]);
  const toggleFavorite = useFormStore((s) => s.toggleFavoriteForm);
  const touchRecent = useFormStore((s) => s.touchRecentForm);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  }, [query, category]);

  const categories = useMemo(() => [...new Set([
    ...catalog.map(form => form.category),
    ...referenceEditions.flatMap(form => form.downloadCategory ? [form.downloadCategory] : []),
  ])].sort(), [catalog]);
  const shown = useMemo(() => {
    return catalog
      .filter((f) => !category || f.category === category)
      .filter((f) => fuzzyMatch(`${f.name} ${f.keywords.join(' ')}`, query) !== null)
      .sort((a, b) => {
        const favDelta = Number(favorites.has(b.formType)) - Number(favorites.has(a.formType));
        if (favDelta) return favDelta;
        return a.title.localeCompare(b.title);
      });
  }, [catalog, category, query, favorites]);

  const downloads = referenceEditions.filter(form => form.downloadCategory && (!category || form.downloadCategory === category)
    && fuzzyMatch(form.name, query) !== null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="flex max-h-[90dvh] flex-col overflow-hidden p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle>Form catalog</DialogTitle>
          <DialogDescription>
            Search published forms by number, title, or nickname.
          </DialogDescription>
        </DialogHeader>

        <FormCatalogStatus />
        <div className="flex shrink-0 items-center gap-2 rounded-md border border-input px-3 focus-within:ring-2 focus-within:ring-ring/50">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search forms"
            aria-label="Search forms"
            className="h-9 min-w-0 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
        </div>

        <div className="flex max-h-[22dvh] shrink-0 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="Filter by category">
          <Button
            type="button"
            size="sm"
            variant={category === null ? 'default' : 'outline'}
            aria-pressed={category === null}
            className="min-h-7 rounded-full px-3 text-xs"
            onClick={() => setCategory(null)}
          >
            All
          </Button>
          {categories.map((cat) => (
            <Button
              key={cat}
              type="button"
              size="sm"
              variant={category === cat ? 'default' : 'outline'}
              aria-pressed={category === cat}
              className="h-auto min-h-7 min-w-0 whitespace-normal rounded-full px-3 text-xs"
              onClick={() => setCategory(category === cat ? null : cat)}
            >
              {cat}
            </Button>
          ))}
        </div>

        <div
          ref={resultsRef}
          role="region"
          aria-label="Form results"
          tabIndex={0}
          className="grid min-h-0 min-w-0 grid-cols-2 gap-3 overflow-x-hidden overflow-y-auto overscroll-contain pr-1 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [scrollbar-gutter:stable] sm:grid-cols-3 md:grid-cols-4"
        >
          {shown.length === 0 && downloads.length === 0 && (
            <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
              No forms match.
            </p>
          )}
          {downloads.map((form) => {
            const { number, title } = splitFormName(form.name.replace(/\.pdf$/i, ''));
            return (
              <a
                key={form.id}
                href={formAssetUrl(form.directory, form.file)}
                download={form.name}
                className={cn(formCardActionClass, 'border border-border bg-card transition-colors hover:border-muted-foreground/40')}
              >
                <FormCardCover src={formAssetUrl(form.directory, 'thumb.png')} />
                <FormCardLabel number={number} title={title} />
                <span className="mt-auto block text-xs text-muted-foreground">
                  <span className="flex items-center gap-1 font-medium">
                    <Download className="size-3 shrink-0" aria-hidden />
                    Download blank PDF
                  </span>
                  {form.requiresDesktopReader && <span className="mt-1 block">Requires a desktop XFA reader</span>}
                </span>
              </a>
            );
          })}
          {shown.map((f) => {
            const isFavorite = favorites.has(f.formType);
            return (
              <div
                key={f.formType}
                className="group relative min-w-0 rounded-lg border border-border bg-card transition-colors hover:border-muted-foreground/40"
              >
                <button
                  type="button"
                  className={formCardActionClass}
                  onClick={() => {
                    onSelect(f.formType);
                    touchRecent(f.formType);
                    onOpenChange(false);
                  }}
                >
                  <FormCardCover
                    key={f.directory}
                    src={formAssetUrl(f.directory, 'thumb.png')}
                  />
                  <FormCardLabel number={f.number} title={f.title} />
                </button>
                <button
                  type="button"
                  aria-label={
                    isFavorite
                      ? `Remove ${f.number || f.title} from favorites`
                      : `Add ${f.number || f.title} to favorites`
                  }
                  aria-pressed={isFavorite}
                  onClick={() => toggleFavorite(f.formType)}
                  className={cn(
                    'absolute right-2 top-2 flex size-8 items-center justify-center rounded-md bg-background/90 outline-none transition-[color,background-color,opacity]',
                    'hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    isFavorite
                      ? 'text-amber-500'
                      : 'text-muted-foreground sm:opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
                  )}
                >
                  <Star className={cn('h-4 w-4', isFavorite && 'fill-current')} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
