import { flushDocumentWrites } from '@/stores/documentsStore';
import { showAppAlert } from '@/stores/alertStore';
/**
 * PWA service-worker registration and update handling (vite-plugin-pwa's
 * useRegisterSW in prompt mode). Updates expose a passive action; the user
 * opens confirmation explicitly. Pending saves still commit before activation.
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useReleaseUpdates } from './useReleaseUpdates';
import { hasNewerPublishedBuild } from '@/lib/publishedBuild';

// Key to signal auto-restore after update reload
export const SW_AUTO_RESTORE_KEY = 'dondocs-sw-auto-restore';

type UpdateAttempt = { phase: 'saving' | 'activating' | 'waiting'; reloadRequested: boolean; offered: ServiceWorker | null };
const UPDATE_UNAVAILABLE = 'The offered update is no longer available. Check for updates and try again.';

function useLegacyServiceWorker() {
  const [showUpdatePrompt, setShowUpdatePrompt] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [newerBuild, setNewerBuild] = useState(false);
  // The live registration, so the focus/reconnect listeners below can trigger an
  // immediate update check (not just wait for the next 60s tick).
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const mounted = useRef(true);
  const updateAttempt = useRef<UpdateAttempt | null>(null);
  const reloading = useRef(false);
  const activationCleanup = useRef<(() => void) | null>(null);
  const pauseUpdate = useCallback((attempt: UpdateAttempt, message: string) => {
    if (!mounted.current || updateAttempt.current !== attempt) return;
    updateAttempt.current = null;
    reloading.current = false;
    setUpdating(false);
    activationCleanup.current?.();
    activationCleanup.current = null;
    showAppAlert({ title: 'Update paused', message });
  }, []);
  const reloadOnce = useCallback(() => {
    const attempt = updateAttempt.current;
    if (!mounted.current || !attempt || attempt.phase === 'saving' || attempt.offered?.state !== 'activated') return;
    attempt.reloadRequested = true;
    // Activation can notify synchronously. Wait for the confirmed activation
    // request to succeed before accepting that notification as a reload.
    if (attempt.phase !== 'waiting' || reloading.current) return;
    reloading.current = true;
    void flushDocumentWrites().then(() => {
      if (!mounted.current || updateAttempt.current !== attempt) return;
      if (attempt.offered?.state !== 'activated') {
        pauseUpdate(attempt, UPDATE_UNAVAILABLE);
        return;
      }
      activationCleanup.current?.();
      activationCleanup.current = null;
      window.location.reload();
    }).catch(error => {
      pauseUpdate(attempt, error instanceof Error ? error.message : String(error));
    });
  }, [pauseUpdate]);

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onNeedReload: reloadOnce,
    onRegisteredSW(swUrl, registration) {
      if (!mounted.current) return;
      console.log('[SW] Registered:', swUrl);

      if (registration) registrationRef.current = registration;
    },
    onRegisterError(error) {
      console.error('[SW] Registration error:', error);
    },
  });

  const activateUpdate = useCallback(async (update: ((reload?: boolean) => Promise<void>) | null, attempt: UpdateAttempt) => {
    await flushDocumentWrites();
    if (!mounted.current || updateAttempt.current !== attempt) return;
    // Resolve the live registration at confirmation time; the prompt can arrive
    // before the registration callback exposes the waiting worker.
    const registration = await navigator.serviceWorker?.getRegistration?.() ?? registrationRef.current;
    if (!mounted.current || updateAttempt.current !== attempt) return;
    const worker = navigator.serviceWorker;
    const offered = registration?.waiting ?? registration?.installing ?? registration?.active;
    if (!offered || offered.state === 'redundant') throw new Error(UPDATE_UNAVAILABLE);
    attempt.offered = offered;
    attempt.phase = 'activating';
    const notify = () => {
      if (mounted.current && updateAttempt.current === attempt) reloadOnce();
    };
    // A first-install tab may receive no controllerchange without clientsClaim.
    // Observe only this confirmed attempt's live offered worker as well.
    const onStateChange = () => {
      if (offered.state === 'redundant') pauseUpdate(attempt, UPDATE_UNAVAILABLE);
      else if (offered.state === 'activated') notify();
    };
    worker?.addEventListener('controllerchange', notify);
    offered.addEventListener('statechange', onStateChange);
    activationCleanup.current = () => {
      worker?.removeEventListener('controllerchange', notify);
      offered.removeEventListener('statechange', onStateChange);
    };
    await update?.(true);
    if (!mounted.current || updateAttempt.current !== attempt) return;
    attempt.phase = 'waiting';
    onStateChange();
    if (attempt.reloadRequested) reloadOnce();
  }, [reloadOnce, pauseUpdate]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      updateAttempt.current = null;
      reloading.current = false;
      activationCleanup.current?.();
      activationCleanup.current = null;
    };
  }, []);

  // Check for a new build the moment a long-lived session comes back to life —
  // when the tab is refocused or the network reconnects — instead of waiting up
  // to 60s for the next poll (or the browser's own ~24h check). This is what
  // gets a fresh build to users who leave the app open for hours/days.
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    const verifyBuild = async () => {
      if (!needRefresh || checking || document.visibilityState === 'hidden') return;
      checking = true;
      // An online navigation can load the latest app through an older worker.
      // A waiting worker alone doesn't say whether this tab needs a reload.
      const newer = await hasNewerPublishedBuild(controller.signal).catch(() => false);
      checking = false;
      if (controller.signal.aborted) return;
      setNewerBuild(newer);
      if (!newer) setShowUpdatePrompt(false);
    };
    const checkNow = () => {
      if (document.visibilityState === 'visible') {
        void registrationRef.current?.update().catch(() => {});
        void verifyBuild();
      }
    };
    void verifyBuild();
    const interval = setInterval(checkNow, 60 * 1000);
    document.addEventListener('visibilitychange', checkNow);
    window.addEventListener('focus', checkNow);
    window.addEventListener('online', checkNow);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', checkNow);
      window.removeEventListener('focus', checkNow);
      window.removeEventListener('online', checkNow);
    };
  }, [needRefresh]);

  // Local inspection only: expose the action without installing a worker.
  const updateAvailable = (needRefresh && newerBuild) || (
    import.meta.env.DEV && new URLSearchParams(window.location.search).get('previewUpdate') === '1'
  );
  const promptUpdate = useCallback(() => {
    if (updateAvailable) setShowUpdatePrompt(true);
  }, [updateAvailable]);

  // User confirms the update, so reload. documentsStore.init auto-resumes the open
  // document, so there's no restore prompt to pre-empt.
  const confirmUpdate = useCallback(() => {
    if (!mounted.current || updateAttempt.current) return;
    const attempt: UpdateAttempt = { phase: 'saving', reloadRequested: false, offered: null };
    updateAttempt.current = attempt;
    setUpdating(true);
    console.log('[SW] User confirmed update, reloading');
    setShowUpdatePrompt(false);
    void activateUpdate(updateServiceWorker, attempt).catch(error => {
      pauseUpdate(attempt, String(error));
    });
  }, [updateServiceWorker, activateUpdate, pauseUpdate]);

  // User dismisses update prompt (update later)
  const dismissUpdatePrompt = useCallback(() => {
    setShowUpdatePrompt(false);
  }, []);

  return {
    updateAvailable,
    promptUpdate,
    showUpdatePrompt,
    confirmUpdate,
    dismissUpdatePrompt,
    offlineReady,
    updating,
  };
}

export const useServiceWorker = __RELEASE_ID__ ? useReleaseUpdates : useLegacyServiceWorker;
