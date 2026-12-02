import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// A second WebKit context contends with PDF rendering on the CI runner.
// Keep each WebKit project serial even when Chromium and Firefox use two workers.
const webkitScheduling = { fullyParallel: false, workers: 1 };

// Keep application browser checks independent of the two-build upgrade harness.
export default defineConfig({
  ...base,
  testMatch: ['conditional-release.spec.ts', 'personnel-packages.spec.ts', 'njp-package.spec.ts', 'navmc10274-native.spec.ts', 'amhs-message.spec.ts', 'directive-formats.spec.ts', 'staff-papers.spec.ts', 'dla-letterhead.spec.ts', 'drawn-signatures.spec.ts', 'public-workflow-guides.spec.ts', 'preview-source-navigation.spec.ts', 'table-word-delivery.spec.ts', 'enclosure-markings.spec.ts', 'technical-volume.spec.ts', 'technical-volume-boundaries.spec.ts', 'correspondence-manual.spec.ts', 'correspondence-proofread.spec.ts', 'proofread.spec.ts', 'protected-pdf-attachments.spec.ts', 'package-roster.spec.ts', 'package-template-maintenance.spec.ts', 'package-assembly-delivery.spec.ts', 'package-jobs.spec.ts', 'package-evidence.spec.ts', 'package-signing.spec.ts', 'official-form-links.spec.ts', 'package-form-editor.spec.ts', 'package-form-review.spec.ts', 'package-work-tracking.spec.ts', 'package-change-impact.spec.ts', 'package-consistency.spec.ts', 'contextual-package-intake.spec.ts', 'administrative-request.spec.ts', 'package-information-editor.spec.ts', 'package-workspace-navigation.spec.ts', 'word-review-return.spec.ts', 'word-offline.spec.ts', 'word-tracked-text.spec.ts', 'word-review-import.spec.ts', 'rich-word-import.spec.ts', 'tagged-pdf.spec.ts', 'package-templates.spec.ts', 'review-redline-pdf.spec.ts', 'structural-review-reconciliation.spec.ts', 'paragraph-move-suggestions.spec.ts', 'paragraph-split-join-suggestions.spec.ts', 'paragraph-insertion-deletion.spec.ts', 'package-review-application.spec.ts', 'package-review-feedback.spec.ts', 'package-review-baselines.spec.ts', 'range-review-reconciliation.spec.ts', 'suggest-changes-mode.spec.ts', 'selected-text-suggestions.spec.ts', 'selected-text-comments.spec.ts', 'package-citation-repair.spec.ts', 'package-citation-reorder.spec.ts', 'package-citation-identities.spec.ts', 'configured-form-repeating-rows.spec.ts', 'configured-form-multiple-selection.spec.ts', 'package-render-comparison.spec.ts', 'encrypted-action-packages.spec.ts', 'review-decision-summary.spec.ts', 'word-layout-qualification.spec.ts', 'word-signature-placement.spec.ts', 'configured-form-batch.spec.ts', 'word-package.spec.ts', 'saved-action-packages.spec.ts', 'configured-form-restoration.spec.ts', 'asset-handoff.spec.ts', 'mechanical-review-proposals.spec.ts', 'review-suggestions.spec.ts', 'review-returns.spec.ts', 'review-rounds.spec.ts', 'change-reports.spec.ts', 'install.spec.ts', 'downloads.spec.ts', 'settings-navigation.spec.ts', 'preview-zoom.spec.ts', 'document-lifecycle.spec.ts', 'formatting-fixes.spec.ts', 'excel-roster.spec.ts', 'reference-citations.spec.ts', 'word-reference-links.spec.ts', 'word-images.spec.ts', 'mechanical-corrections.spec.ts', 'document-comments.spec.ts', 'paragraph-comments.spec.ts', 'review-stack.spec.ts', 'share-expiration.spec.ts', 'manual-signature-fields.spec.ts', 'signing-handoff.spec.ts', 'signing-returns.spec.ts', 'signing-disclosure.spec.ts', 'scanned-document-import.spec.ts', 'document-workflow-integration.spec.ts', 'voice-letter-input.spec.ts', 'joint-three-command.spec.ts', 'letterhead-modes.spec.ts', 'executive-stationery.spec.ts', 'executive-templates.spec.ts', 'print-current-revision.spec.ts', 'page-11-rebuttal.spec.ts', 'window-envelope.spec.ts', 'formal-naval-email.spec.ts', 'unit-directory-identifiers.spec.ts'],
  timeout: 30_000,
  // Browser contexts are isolated. Run two tests at a time in CI, including
  // independent tests from the same spec.
  fullyParallel: !!process.env.CI,
  workers: process.env.CI ? 2 : base.workers,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  use: {
    ...base.use,
    baseURL: 'http://127.0.0.1:4173',
    reducedMotion: 'reduce',
    // Retain local first-failure traces; avoid tracing every successful CI run.
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'msedge', use: { browserName: 'chromium', channel: 'msedge' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', ...webkitScheduling, use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-safari', ...webkitScheduling, use: { ...devices['iPhone 13'] } },
    // iPadOS can send a desktop Mac UA while retaining touch support.
    { name: 'ipad-safari', ...webkitScheduling, use: { ...devices['iPad Pro 11'], userAgent: devices['Desktop Safari'].userAgent } },
    {
      name: 'mobile-chrome-ios',
      ...webkitScheduling,
      use: {
        ...devices['iPhone 13'],
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/135.0.7049.83 Mobile/15E148 Safari/604.1',
      },
    },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
