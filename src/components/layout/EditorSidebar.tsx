import { PACKAGES_DESTINATION, WORKSPACE_DESTINATIONS } from './workspaceNavigation';
import { matchesSearch } from '@/lib/workspaceSearch';
import { formErrorSections } from '@/services/forms/model';
import { useMemo, useState, useRef, useEffect, type ReactNode } from 'react';
import { PanelLeft, Plus, FolderOpen, Search, ListFilter, Trash2, MoreHorizontal, Copy, Pencil, Undo2, History, Pin, PinOff, ArrowDownAZ, Clock, CheckSquare, Check, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { IconTip } from '@/components/ui/icon-tip';
import { SectionRail } from './SectionRail';
import { SidebarResizer } from './SidebarResizer';
import { SidebarSplitter } from './SidebarSplitter';
import { missingEditorSections, getFormSectionError, useEditorSections, errorBearingIds } from './editorSections';
import { useDocumentStore } from '@/stores/documentStore';
import { useFormStore } from '@/stores/formStore';
import { useDocumentsStore, searchableText, type DocumentMeta } from '@/stores/documentsStore';
import { docTypeChip } from '@/types/document';
import { useUIStore, SIDEBAR_WIDTH, SIDEBAR_SPLIT } from '@/stores/uiStore';
import { useEditorOutlineStore } from '@/stores/editorOutlineStore';

function relTime(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return `${Math.floor(d / 7)}w ago`;
}

type RecentsSort = 'recent' | 'name';

const byRecent = (a: DocumentMeta, b: DocumentMeta) => b.updatedAt - a.updatedAt;
const byName = (a: DocumentMeta, b: DocumentMeta) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });

function groupByRecency(metas: DocumentMeta[]): { label: string; items: DocumentMeta[] }[] {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const yesterday = today - 86_400_000;
  const week = today - 7 * 86_400_000;
  const buckets: Record<string, DocumentMeta[]> = { Today: [], Yesterday: [], 'Previous 7 days': [], Older: [] };
  for (const m of metas) {
    if (m.updatedAt >= today) buckets.Today.push(m);
    else if (m.updatedAt >= yesterday) buckets.Yesterday.push(m);
    else if (m.updatedAt >= week) buckets['Previous 7 days'].push(m);
    else buckets.Older.push(m);
  }
  return Object.entries(buckets)
    .filter(([, v]) => v.length > 0)
    .map(([label, items]) => ({ label, items }));
}

// Pinned docs always float to their own group on top; the rest follow the active
// sort — grouped by recency ("recent") or one flat A–Z list ("name").
function buildGroups(metas: DocumentMeta[], sort: RecentsSort): { label: string; items: DocumentMeta[] }[] {
  const cmp = sort === 'name' ? byName : byRecent;
  const pinned = metas.filter((m) => m.pinned).sort(cmp);
  const rest = metas.filter((m) => !m.pinned);
  const groups: { label: string; items: DocumentMeta[] }[] = [];
  if (pinned.length) groups.push({ label: 'Pinned', items: pinned });
  if (sort === 'name') {
    const sorted = [...rest].sort(byName);
    if (sorted.length) groups.push({ label: 'All documents', items: sorted });
  } else {
    groups.push(...groupByRecency([...rest].sort(byRecent)));
  }
  return groups;
}

/**
 * Desktop document library, with an optional section outline above Recents.
 * Workspace utilities remain anchored below the scrolling document list.
 */
export function EditorSidebar({ updateAction }: { updateAction?: ReactNode }) {
  const isMobile = useUIStore((s) => s.isMobile);
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const sidebarWidth = useUIStore((s) => s.sidebarWidth);
  const [showFilter, setShowFilter] = useState(false);
  const showOutline = useUIStore((s) => s.sidebarOutlineVisible);
  const searchOpen = useUIStore((s) => s.commandPaletteOpen);
  const outlineHeight = useUIStore((s) => s.outlineHeight);
  const validationVisible = useUIStore((s) => s.validationVisible);

  // ── Section outline (top) ──────────────────────────────────────────────────
  const { sections, config, isFormsMode, formType } = useEditorSections();

  const activeId = useEditorOutlineStore((s) => s.activeId);
  const jump = (id: string) => { useUIStore.getState().setCommandPaletteOpen(false); useEditorOutlineStore.getState().jump(id); };
  const effectiveActive = sections.some((s) => s.id === activeId) ? activeId : sections[0]?.id ?? null;

  // Error dots: primitive selectors so typing only re-renders the sidebar when
  // a required field crosses a threshold, and never before export.
  const docErrorSignature = useDocumentStore((s) =>
    !validationVisible || isFormsMode
      ? ''
      : missingEditorSections(errorBearingIds(config), s.formData, s.paragraphs, config, s.endItems, s.distributions).join(',')
  );
  const formErrorSignature = useFormStore((s) => {
    if (!validationVisible || !isFormsMode) return '';
    const data = formType === 'navmc_10274' ? s.navmc10274 : formType === 'navmc_118_11' ? s.navmc11811 : null;
    if (!data) return '';
    return sections.filter((sec) => getFormSectionError(formType, sec.id, data)).map((sec) => sec.id).join(',');
  });
  const genericErrors = useDocumentStore(s => validationVisible && isFormsMode && s.genericForm?.definition.formId === formType ? formErrorSections(s.genericForm).join(',') : '');
  const errorSignature = isFormsMode ? genericErrors || formErrorSignature : docErrorSignature;
  const errorIds = useMemo(() => {
    if (!errorSignature) return new Set<string>();
    const flagged = new Set(errorSignature.split(','));
    return new Set(sections.filter((s) => flagged.has(s.id)).map((s) => s.id));
  }, [errorSignature, sections]);

  // ── Recents (bottom) ───────────────────────────────────────────────────────
  const docs = useDocumentsStore((s) => s.docs);
  const currentId = useDocumentsStore((s) => s.currentId);
  const createDocument = useDocumentsStore((s) => s.newDocument);
  const openDocument = useDocumentsStore((s) => s.switchTo);
  const newDocument: typeof createDocument = (kind) => { useUIStore.getState().setCommandPaletteOpen(false); createDocument(kind); };
  const switchTo: typeof openDocument = (id) => { useUIStore.getState().setCommandPaletteOpen(false); openDocument(id); };
  const remove = useDocumentsStore((s) => s.remove);
  const hydrated = useDocumentsStore((s) => s.hydrated);
  const removeMany = useDocumentsStore((s) => s.removeMany);
  const togglePin = useDocumentsStore((s) => s.togglePin);
  const pendingDelete = useDocumentsStore((s) => s.pendingDelete);
  const restoreDeleted = useDocumentsStore((s) => s.restoreDeleted);
  const renameDocument = useDocumentsStore((s) => s.renameDocument);
  const duplicateDocument = useDocumentsStore((s) => s.duplicateDocument);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<RecentsSort>('recent');
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [announce, setAnnounce] = useState('');
  const announceSeq = useRef(0);
  const navRef = useRef<HTMLElement>(null);
  const newBtnRef = useRef<HTMLButtonElement>(null);
  const filterToggleRef = useRef<HTMLButtonElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const pendingRename = useRef<{ id: string; name: string } | null>(null);
  const actionButtons = useRef(new Map<string, HTMLButtonElement>());
  const finishRename = (id: string, restoreFocus: boolean) => {
    setRenamingId(null);
    if (restoreFocus) requestAnimationFrame(() => actionButtons.current.get(id)?.focus());
  };
  // Re-render once a minute so relative timestamps ("just now" → "1m ago") stay
  // fresh on their own, without depending on an unrelated state change.
  const [, setNowTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNowTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const commitRename = (id: string, restoreFocus = false) => {
    renameDocument(id, renameValue);
    finishRename(id, restoreFocus);
  };

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Full-text: match the whole document (subject, recipient, routing, SSIC,
    // body, headings, refs/encls), not just the title.
    const metas = Object.values(docs)
      .filter((d) => (q ? matchesSearch(searchableText(d), q) : true))
      .map((d) => d.meta);
    return buildGroups(metas, sort);
  }, [docs, query, sort]);

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelected(new Set());
  };

  const deleteSelected = () => {
    const ids = [...selected];
    if (ids.length === 0) return exitSelectMode();
    removeMany(ids);
    setAnnounce(`Removed ${ids.length} document${ids.length === 1 ? '' : 's'}`);
    exitSelectMode();
  };

  const handleDelete = (m: DocumentMeta) => {
    // No confirm dialog: remove() is a SOFT delete and the "Removed — Undo"
    // banner gives a recovery window, so an accidental delete is reversible.
    // Pick a focus target next to the removed row so keyboard focus doesn't fall
    // back to <body> when the row unmounts; fall back to the New button.
    const order = groups.flatMap((g) => g.items.map((it) => it.id));
    const idx = order.indexOf(m.id);
    const nextId = order[idx + 1] ?? order[idx - 1] ?? null;
    remove(m.id);
    // Append an alternating zero-width space (8203, not spoken) so deleting two
    // same-titled drafts (blank drafts share a title) still changes the
    // live-region text and re-announces.
    const zwsp = String.fromCharCode(8203).repeat(announceSeq.current++ % 2);
    setAnnounce(`Removed ${m.title}${zwsp}`);
    setTimeout(() => {
      const target = nextId
        ? navRef.current?.querySelector<HTMLElement>(`[data-doc-id="${nextId}"]`)
        : newBtnRef.current;
      target?.focus();
    }, 0);
  };

  const renderNewDocumentMenu = (compact: boolean) => (
    <DropdownMenu>
      <IconTip label="New document" side="right">
        <DropdownMenuTrigger asChild>
          <button ref={compact ? undefined : newBtnRef} type="button" aria-label="New document"
            className={compact
              ? "inline-flex h-9 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"
              : "mb-2 flex min-h-9 w-full items-center gap-2 rounded-md border border-border bg-sidebar-accent/50 px-2 text-[13px] font-medium hover:bg-sidebar-accent"}>
            <Plus aria-hidden="true" className="h-4 w-4 shrink-0" />
            {!compact && <span>New document</span>}
          </button>
        </DropdownMenuTrigger>
      </IconTip>
      <DropdownMenuContent side={compact ? 'right' : 'bottom'} align="start">
        <DropdownMenuItem onSelect={() => newDocument()}>New correspondence</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => newDocument('navmc_10274')}>New NAVMC 10274</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => newDocument('navmc_118_11')}>New NAVMC 118 (11)</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useUIStore.getState().setFormCatalogOpen(true)}>Browse forms…</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useUIStore.getState().setTemplateLoaderOpen(true)}>From template…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (isMobile) return null;

  return (
    <div role="region" aria-label="Workspace sidebar" className="contents">
    <div data-open={!collapsed} className="workspace-sidebar-panel relative hidden shrink-0 overflow-hidden bg-sidebar sm:flex" style={{ width: collapsed ? SIDEBAR_WIDTH.collapsed : sidebarWidth }}>
      <div aria-hidden={collapsed} inert={collapsed} style={{ left: 52 }} className="workspace-sidebar-brand absolute top-2 z-30 flex h-8 items-center gap-1.5 whitespace-nowrap text-[17px] font-semibold tracking-tight">
        <img src={`${import.meta.env.BASE_URL}attachments/marine-coders-logo.svg`} alt="Marine Coders" className="h-7 w-7 shrink-0 object-contain brightness-0 dark:invert" />
        <span>DonDocs</span>
      </div>
      <div className="workspace-sidebar-toggle-position absolute z-30">
        <IconTip label={collapsed ? 'Show sidebar' : 'Hide sidebar'} side="right">
          <button type="button" className="workspace-sidebar-toggle inline-flex items-center gap-0 overflow-hidden rounded-md text-xs font-medium hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"
            data-open={!collapsed} data-tour="workspace-menu" aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
            aria-expanded={!collapsed} aria-controls="workspace-documents"
            onClick={() => useUIStore.getState().toggleSidebar()}>
            <PanelLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
          </button>
        </IconTip>
      </div>
    <nav aria-label="Document shortcuts" aria-hidden={!collapsed} inert={!collapsed} style={{ width: SIDEBAR_WIDTH.collapsed }} className="workspace-collapsed-rail absolute inset-y-0 left-0 flex flex-col items-center gap-1 border-r border-border bg-sidebar pt-[52px] pb-3 pl-px">
      {renderNewDocumentMenu(true)}
      <IconTip label="Search workspace" side="right"><button type="button" onClick={() => useUIStore.getState().setCommandPaletteOpen(true)} className="inline-flex h-9 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"><Search aria-hidden="true" className="h-4 w-4" /></button></IconTip>
      {updateAction && <div className="mt-auto shrink-0 pt-2">{updateAction}</div>}
    </nav>
    <nav
      ref={navRef}
      id="workspace-documents"
      aria-hidden={collapsed}
      inert={collapsed}
      aria-label="Documents"
      style={{ width: sidebarWidth }}
      className="workspace-sidebar-content hidden sm:flex shrink-0 flex-col bg-sidebar"
    >
      <span aria-live="polite" className="sr-only">{announce}</span>

      <div className="workspace-sidebar-actions shrink-0 px-2.5 pt-[52px] pb-4">
        {renderNewDocumentMenu(false)}
        {[
          { label: 'Search workspace', icon: Search, run: () => useUIStore.getState().setCommandPaletteOpen(true) },
          { label: 'Templates', icon: FolderOpen, run: () => useUIStore.getState().setTemplateLoaderOpen(true) },
          PACKAGES_DESTINATION,
        ].map(({ label, icon: Icon, run }) => <button key={label} data-tour={label === 'Templates' ? 'templates' : undefined} type="button" onClick={event => { event.currentTarget.focus();run(); }} aria-current={label === 'Search workspace' && searchOpen ? 'page' : undefined} className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"><Icon className="h-4 w-4" />{label}</button>)}
      </div>
      {showOutline && <>
      {/* On this page: section outline (collapse control shares the label row).
          Height is the user's if they have dragged the splitter, otherwise its
          content — but capped either way so Recents keeps its floor. The cap is
          CSS rather than JS because it has to hold when the window resizes, not
          only when someone drags: before it, a short window left Recents 40px
          with its search box scrolled out of sight. */}
      <div
        ref={outlineRef}
        style={{
          height: outlineHeight ?? undefined,
          maxHeight: `calc(100% - ${SIDEBAR_SPLIT.minRecents + 212}px)`,
          // min beats max in CSS, which is the precedence resolveSplitDrag
          // uses too: in a sidebar too short for both floors the outline keeps
          // its own. Without this the cap alone squeezed it to 8px at a 200px
          // window and the outline became unreachable.
          minHeight: SIDEBAR_SPLIT.minOutline,
        }}
        className="shrink-0 overflow-y-auto px-2 pb-2"
      >
        <div className="flex items-center justify-between px-2.5 pt-2 pb-1">
          <span className="text-xs font-medium text-muted-foreground">
            Contents
          </span>
          <button
            type="button"
            onClick={() => useUIStore.getState().toggleSidebarOutline()}
            aria-label="Hide contents outline" title="Hide contents outline"
            aria-expanded={true}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {sections.length > 1 && (
          <SectionRail sections={sections} activeId={effectiveActive} errorIds={errorIds} onJump={jump} />
        )}
      </div>

      <SidebarSplitter outlineRef={outlineRef} />

      </>}
      {/* Document library: controls stay above the scrolling list. */}
      <div className="@container flex min-h-0 flex-1 flex-col pt-2">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Keep sorting and selection reachable when text size increases. */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-1.5">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">
            Documents
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <IconTip label={showFilter ? 'Hide document filter' : 'Filter documents'}>
              <button ref={filterToggleRef} type="button" aria-label="Filter documents"
                aria-expanded={showFilter} aria-controls={showFilter ? 'document-filter' : undefined}
                onClick={() => { setShowFilter((value) => !value); if (showFilter) setQuery(''); }}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 transition-colors ${showFilter ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                <ListFilter className="h-3.5 w-3.5" />
              </button>
            </IconTip>
            <IconTip label={sort === 'recent' ? 'Sorted by most recent — switch to A–Z' : 'Sorted A–Z — switch to most recent'}>
              <button
                type="button"
                onClick={() => setSort((s) => (s === 'recent' ? 'name' : 'recent'))}
                aria-label={sort === 'recent' ? 'Sort by name' : 'Sort by most recent'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 transition-colors"
              >
                {sort === 'recent' ? <Clock className="h-3.5 w-3.5" /> : <ArrowDownAZ className="h-3.5 w-3.5" />}
              </button>
            </IconTip>
            <IconTip label={selectMode ? 'Exit selection' : 'Select multiple documents'}>
              <button
                type="button"
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                aria-pressed={selectMode}
                aria-label={selectMode ? 'Exit selection' : 'Select multiple documents'}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 transition-colors ${
                  selectMode ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>
            </IconTip>

          </div>
        </div>

        {selectMode && (
          <div className="mx-2 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">
              {selected.size === 0 ? 'Select documents' : `${selected.size} selected`}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={deleteSelected}
                disabled={selected.size === 0}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-destructive outline-none hover:bg-destructive/10 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <Trash2 className="h-3.5 w-3.5" /> Move to Trash
              </button>
              <button
                type="button"
                onClick={exitSelectMode}
                aria-label="Cancel selection"
                className="inline-flex items-center rounded px-1 py-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        {showFilter && (
          <div className="px-2 pb-2">
            <div id="document-filter" className="flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={filterInputRef} autoFocus value={query}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  event.stopPropagation();
                  setShowFilter(false);
                  setQuery('');
                  filterToggleRef.current?.focus();
                }}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search documents"
                aria-label="Search documents"
                className="min-w-0 w-full border-none bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              {query && <button type="button" aria-label="Clear document filter"
                onClick={() => { setQuery(''); filterInputRef.current?.focus(); }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                <X className="h-3.5 w-3.5" />
              </button>}
            </div>
          </div>
        )}

        {pendingDelete && (
          <div className="mx-2 mb-2 flex items-center justify-between gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              Removed <span className="text-foreground">{pendingDelete.title}</span>
            </span>
            <button
              type="button"
              onClick={() => restoreDeleted()}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium text-primary outline-none hover:bg-primary/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {!hydrated ? (
            <ul className="space-y-0.5" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <li key={i} className="flex items-center gap-2 rounded-md px-2.5 py-1.5">
                  <div className="h-4 w-4 shrink-0 animate-pulse rounded bg-muted" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
                    <div className="h-2 w-1/3 animate-pulse rounded bg-muted/70" />
                  </div>
                </li>
              ))}
            </ul>
          ) : groups.length === 0 ? (
            query ? (
              <p className="px-2.5 py-6 text-center text-xs text-muted-foreground">No matching documents.</p>
            ) : (
              <div className="px-3 py-6">
                <p className="text-xs text-muted-foreground">No documents yet.</p>
                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => newDocument()}
                    className="workspace-empty-action workspace-empty-action-primary"
                  >
                    Start a naval letter
                  </button>
                  <button
                    type="button"
                    onClick={() => useUIStore.getState().setTemplateLoaderOpen(true)}
                    className="workspace-empty-action"
                  >
                    Browse templates
                  </button>
                </div>
              </div>
            )
          ) : (
            groups.map((g) => (
              <div key={g.label} className="mb-1.5">
                <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">{g.label}</div>
                <ul className="space-y-0.5">
                  {g.items.map((m) => {
                    const active = m.id === currentId;
                    const isSelected = selected.has(m.id);
                    return (
                      <li
                        key={m.id}
                        className={`group relative flex items-center rounded-md pr-1 transition-colors ${
                          selectMode && isSelected ? 'bg-primary/10' : active && !selectMode ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60'
                        }`}
                      >
                        {selectMode ? (
                          /* Selection mode: the whole row toggles a checkbox. Uses a
                             plain span (not the Radix Checkbox) so we don't nest a
                             button inside this button. */
                          <button
                            type="button"
                            data-doc-id={m.id}
                            onClick={() => toggleSelected(m.id)}
                            aria-pressed={isSelected}
                            className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <span
                              aria-hidden="true"
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
                              }`}
                            >
                              {isSelected && <Check className="h-3 w-3" />}
                            </span>
                            <span title={m.title} className="min-w-0 flex-1 truncate text-sm text-foreground">
                              {m.title}
                            </span>
                            {m.pinned && <Pin className="h-3 w-3 shrink-0 text-primary/70" aria-label="Pinned" />}
                          </button>
                        ) : renamingId === m.id ? (
                          <input
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onBlur={() => commitRename(m.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(m.id, true);
                              else if (e.key === 'Escape') { e.stopPropagation(); finishRename(m.id, true); }
                            }}
                            aria-label={`Rename ${m.title}`}
                            className="min-w-0 flex-1 rounded-md border border-border bg-card px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          />
                        ) : (
                          /* Full names remain available on hover and keyboard focus. */
                          <IconTip label={`${m.title} · ${docTypeChip(m.docType)} · ${relTime(m.updatedAt)}`} side="right">
                          <button
                            type="button"
                            data-doc-id={m.id}
                            onClick={() => switchTo(m.id)}
                            aria-labelledby={`sidebar-document-${m.id}`}
                            aria-current={active ? 'true' : undefined}
                            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <span id={`sidebar-document-${m.id}`} className="min-w-0 flex-1">
                              <span className={`workspace-document-title text-xs leading-5 text-foreground ${active ? 'font-medium' : ''}`}>
                                {m.title}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">
                                {docTypeChip(m.docType)} · {relTime(m.updatedAt)}
                              </span>
                            </span>
                            {m.pinned && <Pin className="h-3 w-3 shrink-0 text-primary/70" aria-label="Pinned" />}
                          </button>
                          </IconTip>
                        )}
                        {/* Row actions: pin / rename / duplicate / version / delete.
                            Hidden in selection mode; revealed on hover/focus otherwise. */}
                        {!selectMode && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                ref={(node) => { if (node) actionButtons.current.set(m.id, node); else actionButtons.current.delete(m.id); }}
                                aria-label={`Actions for ${m.title}`}
                                // Rest at 40% (not fully hidden) and reveal on
                                // row-level hover/focus so tabbing doesn't pop each
                                // '…' 0→100 in turn; always shown on touch (no hover).
                                className="shrink-0 rounded p-1 text-muted-foreground opacity-40 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={(event) => {
                              const pending = pendingRename.current;
                              if (pending) {
                                event.preventDefault();
                                pendingRename.current = null;
                                setRenameValue(pending.name);
                                setRenamingId(pending.id);
                              }
                            }}>
                              <DropdownMenuLabel className="break-words whitespace-normal text-xs font-normal text-muted-foreground">{m.title}</DropdownMenuLabel>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => togglePin(m.id)}>
                                {m.pinned ? (
                                  <><PinOff className="h-3.5 w-3.5" /> Unpin</>
                                ) : (
                                  <><Pin className="h-3.5 w-3.5" /> Pin</>
                                )}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => {
                                  pendingRename.current = { id: m.id, name: m.name ?? m.title };
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" /> Rename
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => duplicateDocument(m.id)}>
                                <Copy className="h-3.5 w-3.5" /> Duplicate
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => {
                                  switchTo(m.id);
                                  useUIStore.getState().setHistoryDocId(m.id);
                                }}
                              >
                                <History className="h-3.5 w-3.5" /> Version history
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => handleDelete(m)}
                                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Move to Trash
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
        </div>
        {/* Reserve space outside the scroll area without moving the footer. */}
        {updateAction && <div aria-hidden="true" className="h-8 shrink-0" />}
      </div>
      <div className="relative shrink-0 px-3 pb-3 pt-4 space-y-0.5">
        {updateAction && <div className="absolute bottom-full left-3 translate-y-6 pb-2">{updateAction}</div>}
        {WORKSPACE_DESTINATIONS.map(({ label, icon: Icon, run }) => <button key={label} data-tour={label === 'Settings' ? 'settings' : undefined} type="button" onClick={(event) => { event.currentTarget.focus(); run(); }} className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 text-[13px] hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring"><Icon className="h-4 w-4" />{label}</button>)}
        <p className="px-3 pt-3 text-[11px] text-muted-foreground">Local workspace</p>
      </div>
    </nav>
    </div>
    {!collapsed && <SidebarResizer />}
    </div>
  );
}
