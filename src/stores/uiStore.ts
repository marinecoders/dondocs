import type { SetStateAction } from 'react';
import type { DocumentWriteReceipt } from '@/lib/documentWrites';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { safeLocalStorage } from '@/lib/compressedStorage';
import type { StorageHealth } from '@/lib/documentsDb';
import type { ZoomMode } from '@/components/pdf/pdfMath';
import { STARTER_EXAMPLE_SECTIONS, type StarterExampleSection } from '@/lib/previewHints';
import { resolveTheme, type Theme } from '@/lib/appearance';

export type EditorLayout = 'focused' | 'scroll';

export type DensityMode = 'compact' | 'comfortable' | 'spacious';

/** Sidebar resizing bounds. Hiding is an independent, explicit action. */
export const SIDEBAR_WIDTH = {
  min: 200,
  max: 420,
  default: 208,
  collapsed: 52,
} as const;

/**
 * The sidebar's other axis: how its height is split between the section
 * outline on top and Recents underneath.
 *
 * Only the floors live here. The outline's height is otherwise CSS — content
 * height by default, capped so Recents always keeps `minRecents` — because the
 * cap has to hold when the window resizes, not only when someone drags.
 */
export const SIDEBAR_SPLIT = {
  /** The outline's floor: its label row and a couple of sections. */
  minOutline: 96,
  /** Recents' floor: header + search + one row, which is where it stops being a list. */
  minRecents: 140,
} as const;

/**
 * The outline height for a pointer `y`, given where the outline starts and how
 * much room the sidebar has. Pure, so the clamping is
 * testable without a DOM — and clamped against the container rather than a
 * constant, since the ceiling moves with the window.
 */
export function resolveSplitDrag(y: number, outlineTop: number, containerHeight: number): number {
  const ceiling = Math.max(SIDEBAR_SPLIT.minOutline, containerHeight - SIDEBAR_SPLIT.minRecents);
  return Math.max(SIDEBAR_SPLIT.minOutline, Math.min(ceiling, y - outlineTop));
}

/** The system's preferred color scheme, for first-time users with no preference set. */
function getSystemTheme(): 'dark' | 'light' {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light'; // Fallback for SSR or unsupported browsers
}

export const starterExampleEditsKey = (id: string) => `dondocs_preview_edits:${id}`;

function checkedStarterExampleEdits(value: unknown): StarterExampleSection[] {
  return Array.isArray(value) ? STARTER_EXAMPLE_SECTIONS.filter(section => value.includes(section)) : [];
}

export function parseStarterExampleEdits(value: string): StarterExampleSection[] {
  try { return checkedStarterExampleEdits(JSON.parse(value)); }
  catch { return []; }
}

function storedStarterExampleEdits(id: string): StarterExampleSection[] {
  const value = safeLocalStorage.getItem(starterExampleEditsKey(id));
  return typeof value === 'string' ? parseStarterExampleEdits(value) : [];
}

interface UIState {
  editorLayout: EditorLayout;
  highlightPackageFormField: boolean;
  setHighlightPackageFormField: (enabled: boolean) => void;
  formEditorLayout: EditorLayout;
  setFormEditorLayout: (layout: EditorLayout) => void;
  setEditorLayout: (layout: EditorLayout) => void;

  // Theme
  theme: Theme;
  setTheme: (theme: Theme) => void;

  // Density
  density: DensityMode;
  setDensity: (density: DensityMode) => void;

  // Preview panel
  previewVisible: boolean;
  previewWidth: number; // percentage (0-100)
  togglePreview: () => void;
  setPreviewVisible: (visible: boolean) => void;
  setPreviewWidth: (width: SetStateAction<number>) => void;
  /** Shared by document/form previews, including across viewer remounts. */
  pdfZoomMode: ZoomMode;
  setPdfZoomMode: (mode: ZoomMode | ((previous: ZoomMode) => ZoomMode)) => void;
  /** PDF viewer thumbnail rail (only offered on 2+ page documents). */
  pdfThumbnailsOpen: boolean;
  setPdfThumbnailsOpen: (open: boolean) => void;

  // Modals
  profileModalOpen: boolean;
  profileManagerOpen: boolean;
  profileEditName: string | null;
  setProfileManagerOpen: (open: boolean) => void;
  openProfileEditor: (name: string | null) => void;
  restoreModalOpen: boolean;
  referenceLibraryOpen: boolean;
  aboutModalOpen: boolean;
  nistModalOpen: boolean;
  /** Endpoint reachability check. Deliberately absent from `partialize`:
   *  nothing it holds is worth carrying across a reload. */
  connectivityModalOpen: boolean;
  batchModalOpen: boolean;
  actionPackagesOpen: boolean;
  actionPackageSelectionId: string | null;
  actionPackageSelectionRevisionId: string | null;
  reviewRoundsOpen: boolean;
  importLetterModalOpen: boolean;
  commandPaletteOpen: boolean;
  findReplaceOpen: boolean;
  templateLoaderOpen: boolean;
  templateSearch: string;
  setTemplateSearch: (query: string) => void;
  piiWarningOpen: boolean;
  structureWarningOpen: boolean;
  documentGuideOpen: boolean;
  proofreadOpen: boolean;
  setProofreadOpen: (open: boolean) => void;
  /** The Document Guide's active tab, in the store so the activation checklist
   *  can deep-link to a tab before opening it. */
  documentGuideTab: 'finder' | 'browse' | 'examples' | 'manual' | 'features';
  /** 'share' | 'import' when open, null when closed */
  shareModal: 'share' | 'import' | null;
  /** The header Save dropdown, controlled here so a guided walkthrough can hold
   *  it open and spotlight the backup items inside it. Session-only. */
  saveMenuOpen: boolean;
  setSaveMenuOpen: (open: boolean) => void;
  /** Mobile-only getting-started sheet (the floating checklist card collides
   *  with the Preview FAB on phones, so mobile gets a bottom sheet opened from
   *  the menu instead). Session-only. */
  checklistSheetOpen: boolean;
  setChecklistSheetOpen: (open: boolean) => void;
  setProfileModalOpen: (open: boolean) => void;
  setRestoreModalOpen: (open: boolean) => void;
  setShareModal: (mode: 'share' | 'import' | null) => void;
  setReferenceLibraryOpen: (open: boolean) => void;
  setAboutModalOpen: (open: boolean) => void;
  setConnectivityModalOpen: (open: boolean) => void;
  setNistModalOpen: (open: boolean) => void;
  setBatchModalOpen: (open: boolean) => void;
  setActionPackagesOpen: (open: boolean) => void;
  openActionPackage: (id: string, revisionId?: string) => void;
  clearActionPackageSelection: () => void;
  setReviewRoundsOpen: (open: boolean) => void;
  setImportLetterModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setFindReplaceOpen: (open: boolean) => void;
  setTemplateLoaderOpen: (open: boolean) => void;
  setPiiWarningOpen: (open: boolean) => void;
  setStructureWarningOpen: (open: boolean) => void;
  setDocumentGuideOpen: (open: boolean) => void;
  setDocumentGuideTab: (tab: UIState['documentGuideTab']) => void;

  // Documents sidebar (recents + section outline)
  sidebarCollapsed: boolean;
  sidebarOutlineVisible: boolean;
  toggleSidebarOutline: () => void;
  /**
   * Sidebar width in px. Pixels rather than a percentage because its content is
   * text at a fixed size — a section label needs the same room on a 13" laptop
   * as on a 27" display, where a percentage would give it three times as much.
   */
  sidebarWidth: number;
  setSidebarWidth: (width: number) => void;
  /** Outline height in px; null means fit its content, which is the default. */
  outlineHeight: number | null;
  setOutlineHeight: (height: number | null) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;

  // Mobile
  isMobile: boolean;
  setIsMobile: (mobile: boolean) => void;
  mobilePreviewOpen: boolean;
  setMobilePreviewOpen: (open: boolean) => void;
  // Mobile-only Recents drawer (the desktop sidebar is hidden on small screens).
  mobileDocsOpen: boolean;
  setMobileDocsOpen: (open: boolean) => void;
  // Version-history modal: the document id whose snapshots to show (null = closed).
  formCatalogOpen: boolean;
  setFormCatalogOpen: (open: boolean) => void;
  settingsOpen: boolean;
  settingsSection: 'appearance' | 'preview' | 'backup';
  setSettingsOpen: (open: boolean, section?: 'appearance' | 'preview' | 'backup') => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  welcomeOpen: boolean;
  welcomeLetterExpanded: boolean;
  setWelcomeOpen: (open: boolean, expandLetter?: boolean) => void;
  documentPositions: Record<string, { top: number; section: string | null; previewPage?: number; previewFraction?: number; layout?: EditorLayout }>;
  rememberPosition: (id: string, top: number, section: string | null, layout?: EditorLayout) => void;
  rememberPreviewPage: (id: string, page: number, fraction?: number) => void;
  starterExampleEdits: Record<string, readonly StarterExampleSection[]>;
  rememberStarterExampleEdits: (id: string, sections: readonly StarterExampleSection[]) => void;
  forgetStarterExampleEdits: (id: string) => void;
  trashOpen: boolean;
  setTrashOpen: (open: boolean) => void;
  historyDocId: string | null;
  setHistoryDocId: (id: string | null) => void;

  // Preview quality
  fullQualityPreview: boolean;
  setFullQualityPreview: (enabled: boolean) => void;

  // Set whenever the current document is actually persisted; drives the passive
  // "Saved" indicator. Session-only UI state (not persisted).
  lastSavedAt: number | null;
  // In-flight persistence state, so the indicator can show "Saving…" and a real
  // "Couldn't save" instead of always claiming "Saved".
  saveWarning: string | null;
  saveStatus: 'idle' | 'pending' | 'saving' | 'saved' | 'error';
  acknowledgeSave: (receipt: DocumentWriteReceipt) => void;
  setSaveStatus: (s: 'idle' | 'pending' | 'saving' | 'error') => void;

  // Drives the section rail's error dots; nothing flags until the first export
  // attempt.
  validationVisible: boolean;
  setValidationVisible: (visible: boolean) => void;

  // How durable local storage is in this browser (probed once at startup); drives
  // the storage-health notice. Not persisted — recomputed each session.
  storageHealth: StorageHealth;
  setStorageHealth: (health: StorageHealth) => void;
  // The health level the user dismissed the notice for (persisted). Keyed to the
  // level so dismissing the milder 'evictable' notice doesn't also hide a later,
  // more serious 'unavailable' one.
  storageNoticeDismissed: StorageHealth | null;
  dismissStorageNotice: () => void;

  // Close all modals (for Escape key)
  closeAllModals: () => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set, get) => ({
      editorLayout: 'focused',
      highlightPackageFormField: false,
      setHighlightPackageFormField: (highlightPackageFormField) => set({ highlightPackageFormField }),
      formEditorLayout: 'scroll',
      setFormEditorLayout: (formEditorLayout) => set({ formEditorLayout }),
      setEditorLayout: (editorLayout) => set({ editorLayout }),
      // Theme - detect system preference for first-time users
      theme: getSystemTheme(),
      setTheme: (theme) => set({ theme }),

      // Density - default comfortable
      density: 'comfortable',
      setDensity: (density) => set({ density }),

      // Preview starts beside the editor; each pane can be resized or hidden.
      previewVisible: true,
      previewWidth: 40,
      togglePreview: () => set((state) => state.isMobile
        ? { mobilePreviewOpen: !state.mobilePreviewOpen }
        : { previewVisible: !state.previewVisible }),
      setPreviewVisible: (visible) => set({ previewVisible: visible }),
      setPreviewWidth: (width) => set((state) => ({
        previewWidth: Math.max(20, Math.min(80, typeof width === 'function' ? width(state.previewWidth) : width)),
      })),
      pdfZoomMode: { kind: 'fit-width' },
      setPdfZoomMode: (mode) => set((state) => ({
        pdfZoomMode: typeof mode === 'function' ? mode(state.pdfZoomMode) : mode,
      })),
      pdfThumbnailsOpen: false,
      setPdfThumbnailsOpen: (open) => set({ pdfThumbnailsOpen: open }),

      // Modals
      profileModalOpen: false,
      profileManagerOpen: false,
      profileEditName: null,
      restoreModalOpen: false,
      referenceLibraryOpen: false,
      aboutModalOpen: false,
      nistModalOpen: false,
      connectivityModalOpen: false,
      batchModalOpen: false,
      actionPackagesOpen: false,
      actionPackageSelectionId: null,
      actionPackageSelectionRevisionId: null,
      reviewRoundsOpen: false,
      importLetterModalOpen: false,
      commandPaletteOpen: false,
      findReplaceOpen: false,
      templateLoaderOpen: false,
      templateSearch: '',
      piiWarningOpen: false,
      structureWarningOpen: false,
      documentGuideOpen: false,
      proofreadOpen: false,
      documentGuideTab: 'browse',
      shareModal: null,
      saveMenuOpen: false,
      setSaveMenuOpen: (open) => set({ saveMenuOpen: open }),
      checklistSheetOpen: false,
      setChecklistSheetOpen: (open) => set({ checklistSheetOpen: open }),
      setProfileModalOpen: (open) => set({ profileModalOpen: open }),
      setProfileManagerOpen: (open) => set({ profileManagerOpen: open }),
      openProfileEditor: (name) => set({ profileEditName: name, profileModalOpen: true }),
      setRestoreModalOpen: (open) => set({ restoreModalOpen: open }),
      setShareModal: (mode) => set({ shareModal: mode }),
      setReferenceLibraryOpen: (open) => set({ referenceLibraryOpen: open }),
      setAboutModalOpen: (open) => set({ aboutModalOpen: open }),
      setConnectivityModalOpen: (open) => set({ connectivityModalOpen: open }),
      setNistModalOpen: (open) => set({ nistModalOpen: open }),
      setBatchModalOpen: (open) => set({ batchModalOpen: open }),
      setActionPackagesOpen: (open) => set({ actionPackagesOpen: open, ...(!open ? { actionPackageSelectionId: null, actionPackageSelectionRevisionId: null } : {}) }),
      openActionPackage: (id, revisionId) => set({ actionPackagesOpen: true, actionPackageSelectionId: id, actionPackageSelectionRevisionId: revisionId ?? null }),
      clearActionPackageSelection: () => set({ actionPackageSelectionId: null, actionPackageSelectionRevisionId: null }),
      setReviewRoundsOpen: (open) => set({ reviewRoundsOpen: open }),
      setImportLetterModalOpen: (open) => set({ importLetterModalOpen: open }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      setFindReplaceOpen: (open) => set({ findReplaceOpen: open }),
      setTemplateSearch: (templateSearch) => set({ templateSearch }),
      setTemplateLoaderOpen: (open) => set({ templateLoaderOpen: open }),
      setPiiWarningOpen: (open) => set({ piiWarningOpen: open }),
      setStructureWarningOpen: (open) => set({ structureWarningOpen: open }),
      setDocumentGuideOpen: (open) => set({ documentGuideOpen: open }),
      setProofreadOpen: (proofreadOpen) => set({ proofreadOpen }),
      setDocumentGuideTab: (tab) => set({ documentGuideTab: tab }),

      // Documents sidebar - expanded by default on desktop
      sidebarCollapsed: false,
      sidebarOutlineVisible: false,
      toggleSidebarOutline: () => set((s) => ({ sidebarOutlineVisible: !s.sidebarOutlineVisible, sidebarCollapsed: false })),
      // 248 was the hard-coded width before this became adjustable, so an
      // existing user sees nothing move until they drag it.
      sidebarWidth: SIDEBAR_WIDTH.default,
      setSidebarWidth: (width) =>
        set({ sidebarWidth: Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, width)) }),
      outlineHeight: null,
      setOutlineHeight: (height) =>
        set({ outlineHeight: height === null ? null : Math.max(SIDEBAR_SPLIT.minOutline, height) }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),

      // Mobile
      isMobile: false,
      setIsMobile: (mobile) => set({ isMobile: mobile }),
      mobilePreviewOpen: false,
      setMobilePreviewOpen: (open) => set({ mobilePreviewOpen: open }),
      mobileDocsOpen: false,
      setMobileDocsOpen: (open) => set({ mobileDocsOpen: open }),
      formCatalogOpen: false,
      setFormCatalogOpen: (open) => set({ formCatalogOpen: open }),
      settingsOpen: false,
      settingsSection: 'appearance',
      setSettingsOpen: (open, section = 'appearance') => set({ settingsOpen: open, settingsSection: section }),
      helpOpen: false,
      setHelpOpen: (open) => set({ helpOpen: open }),
      welcomeOpen: false,
      welcomeLetterExpanded: false,
      setWelcomeOpen: (open, expandLetter = false) => set({ welcomeOpen: open, welcomeLetterExpanded: expandLetter }),
      documentPositions: {},
      rememberPosition: (id, top, section, layout) => set((s) => {
        const positions = { ...s.documentPositions };
        delete positions[id];
        positions[id] = { ...s.documentPositions[id], top, section, layout: layout ?? s.editorLayout };
        return { documentPositions: Object.fromEntries(Object.entries(positions).slice(-200)) };
      }),
      rememberPreviewPage: (id, page, fraction) => set((s) => {
        const positions = { ...s.documentPositions };
        delete positions[id];
        positions[id] = { ...(s.documentPositions[id] ?? { top: 0, section: null }), previewPage: Math.max(1, Math.floor(page)), previewFraction: fraction };
        return { documentPositions: Object.fromEntries(Object.entries(positions).slice(-200)) };
      }),
      starterExampleEdits: {},
      rememberStarterExampleEdits: (id, sections) => {
        const before = get().starterExampleEdits[id] ?? [];
        const saved = storedStarterExampleEdits(id);
        const next = STARTER_EXAMPLE_SECTIONS.filter(section =>
          before.includes(section) || saved.includes(section) || sections.includes(section));
        if (sections.length && next.some(section => !saved.includes(section))) {
          safeLocalStorage.setItem(starterExampleEditsKey(id), JSON.stringify(next));
        }
        if (next.some(section => !before.includes(section))) {
          set(s => ({ starterExampleEdits: { ...s.starterExampleEdits, [id]: next } }));
        }
      },
      forgetStarterExampleEdits: id => {
        safeLocalStorage.removeItem(starterExampleEditsKey(id));
        if (!get().starterExampleEdits[id]) return;
        const next = { ...get().starterExampleEdits };
        delete next[id];
        set({ starterExampleEdits: next });
      },
      trashOpen: false,
      setTrashOpen: (open) => set({ trashOpen: open }),
      historyDocId: null,
      setHistoryDocId: (id) => set({ historyDocId: id }),

      // Preview quality - off by default for performance
      fullQualityPreview: false,
      setFullQualityPreview: (enabled) => set({ fullQualityPreview: enabled }),

      // Auto-save indicator
      lastSavedAt: null,
      saveWarning: null,
      saveStatus: 'idle',
      acknowledgeSave: (receipt) => set({ lastSavedAt: receipt.committedAt, saveStatus: 'saved', saveWarning: null }),
      setSaveStatus: (s) => set({ saveStatus: s, saveWarning: null }),

      // Validation visibility
      validationVisible: false,
      setValidationVisible: (visible) => set({ validationVisible: visible }),

      // Storage durability (probed at startup) + one-time notice dismissal
      storageHealth: 'ok',
      setStorageHealth: (storageHealth) => set({ storageHealth }),
      storageNoticeDismissed: null,
      dismissStorageNotice: () => set((s) => ({ storageNoticeDismissed: s.storageHealth })),

      // Close all modals
      closeAllModals: () => set({
        formCatalogOpen: false,
        settingsOpen: false,
        helpOpen: false,
        welcomeOpen: false,
        trashOpen: false,
        profileModalOpen: false,
        profileManagerOpen: false,
        profileEditName: null,
        restoreModalOpen: false,
        referenceLibraryOpen: false,
        aboutModalOpen: false,
        nistModalOpen: false,
        batchModalOpen: false,
        actionPackagesOpen: false,
        actionPackageSelectionId: null,
        actionPackageSelectionRevisionId: null,
        reviewRoundsOpen: false,
        importLetterModalOpen: false,
        commandPaletteOpen: false,
        findReplaceOpen: false,
        templateLoaderOpen: false,
        documentGuideOpen: false,
        proofreadOpen: false,
        mobilePreviewOpen: false,
        mobileDocsOpen: false,
        historyDocId: null,
        shareModal: null,
        // piiWarningOpen is not closed by Escape, to avoid dismissing a security
        // warning by accident. structureWarningOpen is left out for a different
        // reason: the export it interrupted is parked in a ref, and closing the
        // flag without running the modal's own cancel would strand it. Its
        // Dialog handles Escape itself, which does route through cancel.
      }),
    }),
    {
      name: 'dondocs_ui',
      version: 1,
      migrate: (persisted) => {
        const { colorScheme, ...preferences } = (persisted ?? {}) as Record<string, unknown>;
        return { ...preferences, theme: resolveTheme({ ...preferences, colorScheme }, getSystemTheme()) };
      },
      // Guarded storage so a boot-time set() can't throw under blocked site data.
      storage: createJSONStorage(() => safeLocalStorage),
      merge: (persisted, current) => {
        const { starterExampleEdits, ...preferences } = (persisted ?? {}) as Partial<UIState>;
        // Move preview history from the old shared settings entry to one key
        // per draft so unrelated settings writes in other tabs cannot erase it.
        const migrated = { ...current.starterExampleEdits };
        for (const [id, value] of Object.entries(starterExampleEdits ?? {})) {
          const legacy = checkedStarterExampleEdits(value);
          if (!legacy.length) continue;
          const saved = storedStarterExampleEdits(id);
          const sections = STARTER_EXAMPLE_SECTIONS.filter(section =>
            saved.includes(section) || legacy.includes(section) || migrated[id]?.includes(section));
          safeLocalStorage.setItem(starterExampleEditsKey(id), JSON.stringify(sections));
          migrated[id] = sections;
        }
        return { ...current, ...preferences, starterExampleEdits: migrated };
      },
      partialize: (state) => ({
        documentPositions: state.documentPositions,
        theme: state.theme,
        density: state.density,
        editorLayout: state.editorLayout,
        highlightPackageFormField: state.highlightPackageFormField,
        formEditorLayout: state.formEditorLayout,
        previewVisible: state.previewVisible,
        previewWidth: state.previewWidth,
        pdfZoomMode: state.pdfZoomMode,
        pdfThumbnailsOpen: state.pdfThumbnailsOpen,
        fullQualityPreview: state.fullQualityPreview,
        sidebarCollapsed: state.sidebarCollapsed,
        sidebarOutlineVisible: state.sidebarOutlineVisible,
        sidebarWidth: state.sidebarWidth,
        outlineHeight: state.outlineHeight,
        storageNoticeDismissed: state.storageNoticeDismissed,
      }),
    }
  )
);
