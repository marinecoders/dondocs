import { useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { TourButton } from '@/components/tour/TourButton';
import { useTourStore } from '@/stores/tourStore';
import { useUIStore } from '@/stores/uiStore';
import { getDeviceInfo } from '@/utils/device';
import { isFirstVisit } from '@/lib/firstVisit';
// Script face for the "Marine Coders" sign-off. Self-hosted via @fontsource
// (same-origin, no web-font CDN) to stay air-gap safe.
import '@fontsource/damion/400.css';

// Banner lockup (letter masthead) and seal (chop beside the signature). Both are
// light artwork on transparent, so brightness(0) renders them as black ink on the
// cream paper. The seal matches the app's background watermark.
const BANNER_SRC = `${import.meta.env.BASE_URL}attachments/marine-coders-banner.webp`;
const SEAL_SRC = `${import.meta.env.BASE_URL}attachments/marine-coders-logo.svg`;

// Cream paper + dark ink: a self-contained surface, so its colors live here
// rather than in the app theme tokens.
const PAPER_BG = '#faf8f2';
const INK = '#1d2128';
const INK_MUTED = '#3a3f48';
const SERIF = 'Georgia, "Times New Roman", serif';
const SIG_FONT = "'Damion', cursive";
// Fixed issue date: the welcome letter is dated once, not on every visit.
const ISSUE_DATE = '29 Dec 2025';

export function WelcomeModal({ onStartWriting }: { onStartWriting?: () => boolean }) {
  const open = useUIStore((state) => state.welcomeOpen);
  const setOpen = useUIStore((state) => state.setWelcomeOpen);
  const expandLetter = useUIStore((state) => state.welcomeLetterExpanded);
  const nextAction = useRef<'templates' | 'write' | 'tour' | null>(null);
  const finish = (action: NonNullable<typeof nextAction.current>) => {
    nextAction.current = action;
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={next => setOpen(next)}>
      <DialogContent
        className="sm:max-w-lg p-0 gap-0 overflow-hidden max-h-[calc(100dvh-2rem)] flex flex-col"
        showCloseButton={false}
        onCloseAutoFocus={event => {
          const action = nextAction.current;
          nextAction.current = null;
          if (action === 'templates') {
            queueMicrotask(() => useUIStore.getState().setTemplateLoaderOpen(true));
          } else if (action === 'tour') {
            queueMicrotask(() => useTourStore.getState().start());
          } else if (action === 'write' && onStartWriting?.()) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="shrink-0 px-5 pt-5 pb-3 text-left sm:px-6">
          <DialogTitle>Welcome aboard DonDocs</DialogTitle>
          <DialogDescription>Draft naval correspondence and forms with a live preview. Your work stays in this browser.</DialogDescription>
        </DialogHeader>

        <details open={expandLetter} className="min-h-0 overflow-y-auto px-5 sm:px-6">
          <summary className="w-fit cursor-pointer rounded py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
            Read the welcome letter
          </summary>
          <div
            className="rounded-[3px] px-6 py-6 sm:px-8 shadow-xl"
            style={{ backgroundColor: PAPER_BG, color: INK, fontFamily: SERIF }}
          >
            {/* Letterhead: the wide Marine Coders lockup, engraved in black. */}
            <div className="mb-3">
              <img
                src={BANNER_SRC}
                alt="Marine Coders"
                className="mx-auto"
                decoding="sync"
                fetchPriority="high"
                style={{ height: '46px', filter: 'brightness(0)' }}
              />
              <div style={{ borderTop: `1px solid ${INK}`, marginTop: '12px' }} />
            </div>

            <p className="text-right" style={{ fontSize: '12px', color: INK_MUTED, margin: '0 0 14px' }}>
              {ISSUE_DATE}
            </p>

            <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
              <div className="flex">
                <span className="font-bold" style={{ width: '58px', flexShrink: 0 }}>From:</span>
                <span>Marine Coders</span>
              </div>
              <div className="flex">
                <span className="font-bold" style={{ width: '58px', flexShrink: 0 }}>To:</span>
                <span>New User</span>
              </div>
              <div className="flex" style={{ marginBottom: '12px' }}>
                <span className="font-bold" style={{ width: '58px', flexShrink: 0 }}>Subj:</span>
                <span className="font-bold" style={{ letterSpacing: '0.02em' }}>WELCOME ABOARD DONDOCS</span>
              </div>

              <div className="flex" style={{ marginBottom: '10px' }}>
                <span style={{ width: '20px', flexShrink: 0 }}>1.</span>
                <span>
                  DonDocs drafts Department of the Navy correspondence and forms to SECNAV M-5216.5
                  standard: naval letters, endorsements, memoranda, and NAVMC forms, all properly
                  typeset. Document processing runs in your browser. Your workspace is stored on this
                  device; you choose when to export, back up, or share a document.
                </span>
              </div>
              <div className="flex" style={{ marginBottom: '10px' }}>
                <span style={{ width: '20px', flexShrink: 0 }}>2.</span>
                <span>
                  DonDocs is in open beta. Treat each draft as your own work and check every document
                  against the governing instruction before you sign or release it.
                </span>
              </div>
              <div className="flex">
                <span style={{ width: '20px', flexShrink: 0 }}>3.</span>
                <span>
                  Your feedback drives this tool. Send a bug or an idea from the Help menu and the next
                  version will be better for it. <em>Semper Fidelis.</em>
                </span>
              </div>
            </div>

            {/* Signature block: signed once, with the < EGA > seal as the chop. */}
            <div className="flex items-center justify-end gap-4" style={{ marginTop: '24px' }}>
              <div className="text-right">
                <div style={{ fontFamily: SIG_FONT, fontSize: '34px', lineHeight: 1, color: '#1a2740' }}>
                  Marine Coders
                </div>
                <div style={{ fontSize: '11px', letterSpacing: '0.06em', color: INK_MUTED, marginTop: '2px' }}>
                  marines.dev
                </div>
              </div>
              <img
                src={SEAL_SRC}
                alt=""
                aria-hidden="true"
                decoding="sync"
                fetchPriority="high"
                style={{ height: '52px', filter: 'brightness(0)', opacity: 0.9 }}
              />
            </div>
          </div>
        </details>

        <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 px-5 py-4 sm:px-6">
          <TourButton variant="ghost" size="default" onClick={() => finish('tour')}>
            Take a quick tour
          </TourButton>
          <TourButton variant="outline" size="default" onClick={() => finish('templates')}>
            Browse templates
          </TourButton>
          <TourButton size="default" arrow="next" onClick={() => finish('write')}>
            Start writing
          </TourButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Export helper to reset welcome modal (for settings/help menu)
export function resetWelcomeModal() {
  useUIStore.getState().setWelcomeOpen(true, true);
}

/**
 * Greet a first-time visitor. App calls this only on a fresh start that didn't
 * arrive through a share or companion link, so a recipient opening a document
 * goes straight to it. It opens only when this browser had never used DonDocs
 * before this load, so nobody who has been here before sees it unasked.
 */
export function showWelcomeOnFirstVisit() {
  if (!isFirstVisit()) return;
  // In-app browsers get the browser-compatibility notice instead.
  if (getDeviceInfo().isInAppBrowser) return;
  useUIStore.getState().setWelcomeOpen(true);
}
