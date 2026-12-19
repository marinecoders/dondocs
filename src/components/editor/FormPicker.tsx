import { FormCatalogStatus } from '@/components/editor/FormCatalogStatus';
import { useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Search, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { fuzzyMatch } from '@/lib/fuzzyMatch';
import { useFormCatalog, type CatalogForm } from '@/services/formCatalog';
import { useFormStore } from '@/stores/formStore';
import { useDocumentStore } from '@/stores/documentStore';
import type { FormType } from '@/types/document';

/**
 * Searchable form picker (replaces the flat Form Type dropdown). Type a form
 * number, a title fragment, or Marine vocabulary ("page 11", "6105", "UPB") —
 * matches fuzzily over all three. Results group under Favorites / Recent /
 * category headers, so the list stays navigable as the catalog grows.
 */
export function FormPicker({
  value,
  onSelect,
  onBrowse,
}: {
  value: FormType;
  onSelect: (formType: FormType) => void;
  onBrowse?: (trigger: HTMLButtonElement | null) => void;
}) {
  const catalog = useFormCatalog();
  const favorites = useFormStore((s) => s.favoriteForms);
  const recents = useFormStore((s) => s.recentForms);
  const touchRecent = useFormStore((s) => s.touchRecentForm);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeFormType, setActiveFormType] = useState<FormType | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openingCatalog = useRef(false);
  const listId = useId();
  const pinned = useDocumentStore(s => s.genericForm?.definition);

  const current = catalog.find((f) => f.formType === value);

  const groups = useMemo(() => {
    const matches = (f: CatalogForm) =>
      fuzzyMatch(`${f.name} ${f.keywords.join(' ')}`, query) !== null;
    const hit = catalog.filter(matches);
    const q = query.trim();
    const used = new Set<string>();
    const byFormType = new Map(hit.map(form => [form.formType, form]));
    const take = (ids: string[]) => ids.flatMap(id => {
      const form = byFormType.get(id);
      if (!form || used.has(form.formType)) return [];
      used.add(form.formType);
      return [form];
    });
    const out: Array<{ label: string; forms: CatalogForm[] }> = [];
    // Published forms already passed review. Keep personal shortcuts first.
    if (!q) {
      const fav = take(favorites);
      if (fav.length) out.push({ label: 'Favorites', forms: fav });
      const rec = take(recents);
      if (rec.length) out.push({ label: 'Recent', forms: rec });
    }
    const rest = hit.filter((f) => !used.has(f.formType));
    for (const cat of [...new Set(rest.map((f) => f.category))].sort()) {
      out.push({ label: cat, forms: rest.filter((f) => f.category === cat) });
    }
    return out;
  }, [catalog, favorites, recents, query]);
  const options = groups.flatMap(group => group.forms);
  const optionId = (form: CatalogForm) => `${listId}-${form.formType}`;
  const activeIndex = options.findIndex(form => form.formType === activeFormType);
  const active = options[activeIndex];

  const moveActive = (index: number) => {
    const form = options[index];
    setActiveFormType(form?.formType ?? null);
    if (form) document.getElementById(optionId(form))?.scrollIntoView({ block: 'nearest' });
  };

  const pick = (f: CatalogForm) => {
    onSelect(f.formType);
    touchRecent(f.formType);
    setOpen(false);
    setQuery('');
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        openingCatalog.current = false;
        setOpen(o);
        setActiveFormType(null);
        if (!o) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          ref={triggerRef}
          aria-description="Change form type"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between gap-2 font-normal"
        >
          <span className="min-w-0 whitespace-normal text-left wrap-anywhere">{current?.name ?? (pinned?.formId === value ? pinned.label : 'Select form type')}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex max-h-[var(--radix-popover-content-available-height)] w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0" align="start" onCloseAutoFocus={event => {
        if (openingCatalog.current) {
          event.preventDefault();
          openingCatalog.current = false;
        }
      }} onOpenAutoFocus={event => {
        event.preventDefault();
        inputRef.current?.focus();
      }}>
        <FormCatalogStatus />
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveFormType(null); }}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={active ? optionId(active) : undefined}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || !options.length) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                moveActive(event.key === 'ArrowDown' ? (activeIndex + 1) % options.length : activeIndex <= 0 ? options.length - 1 : activeIndex - 1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                pick(active ?? options[0]);
              }
            }}
            placeholder="Search forms — try a number, title, or “page 11”"
            aria-label="Search forms"
            className="h-9 border-0 bg-transparent px-0 shadow-none dark:bg-transparent focus-visible:ring-0"
          />
        </div>
        <div id={listId} className="min-h-0 max-h-72 overflow-y-auto p-1" role="listbox" aria-label="Forms">
          {groups.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">No forms match.</p>
          )}
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <p className="px-2 pb-1 pt-2 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                {g.label}
              </p>
              {g.forms.map((f) => (
                <button
                  key={`${g.label}:${f.formType}`}
                  type="button"
                  id={optionId(f)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={f.formType === value}
                  onMouseMove={() => setActiveFormType(f.formType)}
                  onClick={() => pick(f)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm outline-none',
                    'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent',
                    active === f && 'bg-accent text-accent-foreground'
                  )}
                >
                  <Check
                    className={cn('h-4 w-4 shrink-0', f.formType === value ? 'opacity-100' : 'opacity-0')}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    {f.number && <><span className="text-muted-foreground">{f.number}</span>{' '}</>}{f.title}
                  </span>
                  {favorites.includes(f.formType) && (
                    <Star className="h-3 w-3 shrink-0 fill-current text-muted-foreground" aria-hidden />
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
        {onBrowse && <div className="shrink-0 border-t border-border p-1">
          <Button variant="ghost" className="w-full justify-start" onClick={() => {
            openingCatalog.current = true;
            setOpen(false);
            setQuery('');
            onBrowse(triggerRef.current);
          }}>Browse all forms…</Button>
        </div>}
      </PopoverContent>
    </Popover>
  );
}
