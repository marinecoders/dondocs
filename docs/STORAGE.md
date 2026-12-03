# Storage Architecture

Browser documents live in IndexedDB; smaller stores and recovery buffers use
localStorage and sessionStorage. There is no remote document registry. The
local companion is a separate optional service. This document describes where
data lives, when a save is acknowledged, and what happens when writes fail.

## Where data lives

### IndexedDB — the source of truth for documents

Database `dondocs` (version 2), three object stores. All access goes through
`src/lib/documentsDb.ts`; nothing else touches IndexedDB directly. The v1→v2
upgrade is purely additive — it creates the `attachments` store and leaves
existing records untouched.

| Store | Contents |
|-------|----------|
| `documents` (keyPath `id`) | One record per document: `{ id, meta, session }`. `meta` is the Recents row (title, docType, updatedAt, pinned, user-set name); `session` is the full serialized document. |
| `app` (key/value) | `currentId` (resume pointer), `backupFileHandle` (the synced-backup `FileSystemFileHandle` — handles are structured-cloneable), `legacyMigratedIds` (migration ledger), `batch:<id>` (generated batch output bytes), `snap:<docId>` (the 10 most recent document versions), `review:<roundId>` (a pinned review baseline), and `review-copy:<docId>` (the copied draft's round/checksum association). |
| `attachments` (keyPath `id`) | Enclosure and signature image bytes: `{ id, name, type, size, data }` (`data` is the raw `ArrayBuffer`). A serialized enclosure keeps only a `fileRef` (id + name/size/type) into this store, so the blob loads once and never bloats a document record. Bytes are written on attach (`src/lib/attachments.ts`) and streamed back into the live document by `rehydrateEnclosureFiles`. Ids are random (not content-addressed): `crypto.subtle` needs a secure origin an air-gapped `http://` deployment may lack, so there is no cross-enclosure dedup. Reachability inventory marks references from saved and live documents, history, snapshots, form buffers, profiles, and staged writes. Automatic deletion is deferred: older tabs can still own unsaved references that this tab cannot discover. A candidate orphan is retained, and unreadable roots abort the inventory. |

Two contracts in `documentsDb.ts` matter more than the rest:

- **Writes resolve on transaction commit, not request success.** `run()` waits
  for `oncomplete`, so `idbPutDocument` returning `true` means the write is
  durable. A `false` is what drives the "Couldn't save" state in the UI.
- **A failed read is not an empty library.** `idbGetAllDocuments` returns
  `null` on a read failure and `[]` only for a genuinely empty registry. Every
  consumer (hydration, backups, import) branches on the difference — treating
  failure as empty is how a broken database ends up overwriting a good backup
  file with nothing.

Snapshot writes (`idbAddSnapshot`) do their read-modify-write of the ring in a
single transaction, so concurrent writers — a restore's safety snapshot racing
an explicit Save's checkpoint — serialize instead of losing an update.

The cached connection resets on `onclose`/`onversionchange`, so a
browser-forced close (storage eviction, "clear site data") doesn't wedge
persistence for the rest of the page lifetime.

### Pinned review baselines

Review rounds reuse `DocSnapshot` and immutable attachment handles. A pin remains
outside the ten-entry History ring and survives permanent deletion of its source.
The workspace-wide **Document actions → Review rounds…** list keeps these pins
reachable when their source is gone. Attachment inventory and workspace backup
include their resource roots; an unreadable or invalid pin aborts collection and
backup rather than being treated as an empty inventory.

The local owner binding is separate from the portable source ID. Importing a
reviewer file cannot claim ownership of a local document with a matching ID.
Its `meta.nativeReviewText` reader hint preserves captured native text on reload
and reopen; the hint grants no review or source authority and is ignored for forms.
A received draft, its baseline pin and its reviewer link commit in one IndexedDB
transaction. Its checksum binds the captured native text, timestamp and portable
attachment bytes. Checksums need HTTPS or localhost and do not authenticate a sender.

Reviewer files use the `dondocs-review-copy` version 1 envelope around the existing
portable draft format. They are unencrypted and limited to 100 MB. Workspace
backups containing review records or review-derived native copies use version 7,
those containing imported-return receipts use version 8, and those with suggested
replacements or decisions use version 9; ordinary comment-bearing backups
remain version 6 and ordinary backups without comments remain version 5. Older
readers reject the new review envelope/version instead of silently dropping links.
Review recovery validates required bytes/checksums before installing its records;
a conflict or failed write leaves that review section uninstalled.

Comment-only returns use a strict `dondocs-review-return` version 1 envelope with
round ID, baseline digest, full discussion records and required rendered handling
labels. They contain no draft body or attachment files and are limited to 2 MB.
The receiver rederives handling against its local baseline and applies a three-way
merge of baseline, current discussions and returned discussions by stable IDs.
Competing updates require a choice; no paragraph-index or text guessing reattaches
feedback. Labels are rendered information, not signed classification or identity.

The existing document writer queues a typed return marker with its exact revision.
One conditional `documents` + `app` transaction writes the discussion revision and
`review-return:<round>:<return>` receipt together. A receipt-only operation remains
unsaved until it commits. Subsequent body edits and Undo follow that revision in
the same queue. Save acknowledgements use the writer's real committed receipt.
Review-bearing session journals use a versioned wrapper so older readers fail
closed. Unreplayable/unknown intent is retained separately from the ordinary
write journal, which subsequent unrelated saves may replace.

Portable active-draft exports wait for their pending return receipts. Workspace
backup also blocks while any unresolved review intent remains. Version 8 backup
captures receipts and saved owner discussions in one read transaction; restore
installs receipts only beside a matching saved discussion revision and owner pin.
A newer local revision keeps its discussions and reports skipped receipt recovery.
Committed receipts remain after Undo, so reopening the same return never reapplies
it. Deleting a baseline releases its links and committed receipts; editable copies
and downloaded files remain. Receipts for a permanently deleted owner need no
portable acknowledgement and are omitted from a workspace backup.

Suggested replacements live in `review-suggestions:<document>:<round>` records,
outside the native session and clean export model. They bind immutable expected
text to a supported field, stable plain-paragraph ID, or precise selected range
in the pinned baseline. Selected ranges reuse the comment range contract: stable
paragraph ID, document type, full immutable paragraph context and UTF-16 offsets
at complete character boundaries. Suggestion targets cannot supply comment tracking
or detached state as replacement authority. The guarded writer checks exact context
and splices only that selected span. Range reconciliation compares every optimal
bounded grapheme alignment of baseline and current paragraph text. Independent
outside edits are retained only when all alignments agree; touching edits,
repeated-text ambiguity and work beyond the comparison budget require a deliberate
owner resolution. No matching-quote search supplies identity.

Selected acceptances use suggestion state version 2 and retain a resolution
`range: { context, start, end }`, `expectedCurrent` and accepted `value` alongside
the immutable baseline proposal. Explicit resolutions may choose a current range
or caret after reviewing baseline/current/proposed values. The writer requires the
full captured current paragraph to remain exact, validates complete characters and
supported plain text, and derives only that scoped splice. Undo/Redo use the actual
accepted current range, preserving independent newer text and verifying exact
comment transformations. Old version 1 range decisions remain readable. Every
retained current context counts against the same 200,000-character suggestion
budget; each paragraph/replacement remains limited to 20,000 characters.
Retained range context counts against suggestion text limits and is scanned with
reviewer text before transfer or acceptance.
Paragraph movement uses the same structural schema, owner-bound writer, receipts,
portable returns, backups and tagged history path. A `move-paragraph` operation
captures `paragraphId`, `destinationId`, `placement`, the smallest complete
contiguous `before`/`after` corridor, its stable boundary gap and its parent ID.
Only same-parent sibling subtrees are supported. Semantic validation derives the
exact full-node permutation and compares every property; supplied after-arrays
cannot authorize hidden text, identity, marking, reference or resource edits.
Current source/destination subtrees and every surviving node's parent are checked
again in both directions. Neighbour text and work outside the captured corridor
survive. Node IDs and selected-text comment anchors do not change on a move;
paragraph numbering remains derived. `inspectReviewSuggestion` exposes a
`movement` view with explicit source/destination IDs, placement, moved subtree IDs
and readable description for captured summaries and redlines.

Native moves preserve existing figure handles and bytes. Reviewer copies cannot
construct move proposals whose captured corridor includes figures, since portable
import creates different local handles; this is refused with comment recovery.
No handle equivalence or content identity is inferred. All nested operation
strings participate in existing bounded review handling/privacy scans. Pending
movement operations remain outside clean document rendering and templates.

Paragraph split/join suggestions extend the same structural target and scoped
writer. Their full before objects must equal the reviewed baseline; full after
objects must equal the deterministic result of the explicit split offset or join
separator, including every supported nontext property. Stable adjacent boundaries,
parent identity and leaf constraints are rechecked against the current draft.
No arbitrary after object, hidden metadata change or complete-session restoration
is accepted. New split identities are generated once and checked against document,
discussion and retained review/history reservations. Exact comment replay proves
that Undo restores only effects of the tagged acceptance.

Accepted structural mappings may add `tracking.paragraphId` to a selected-text
comment. The original paragraph ID, quote, context, offsets and deliberate
reattachment history remain immutable. Only known contained spans receive that
explicit destination; changed, crossing or ambiguous spans detach. Resolvers,
navigation, later edits and identity reservations use the effective tracked ID.
Returned tracking remains runtime data without authority over the owner's mapping.
Tracking context and destination identity count against retained-context budgets
and use the existing privacy, draft/share and backup policies; clean output omits
all discussion metadata. Cross-paragraph tracking requires DonDocs 1.3.114 or later.
Earlier strict readers reject a draft or backup containing this destination field
before import; keep the original file and reopen it in a compatible build. The
review model remains version 3 because original anchors and quotes are unchanged.
Keep a current workspace backup before rolling back an installed build; an older
on-device reader cannot be made compatible by a new build.

Suggest Changes mode holds one unsaved paragraph draft in the mounted review
editor. Native input selections expand one exact baseline range; typing never
writes the document or baseline. Separate edits share one displayed contiguous
span. Saving creates a normal selected-range suggestion through the same writer;
there is no separate persistence record or native-session metadata. Cancel drops
the local draft. Unsaved typing blocks review navigation and registers the browser
leave-page warning; it is not persisted across tab closure or reload. Saved typed
suggestions use the existing backup, feedback-return and decision records.
Paragraph insertion/deletion extends the existing strict suggestion target union
with `kind: "structure"`, document type and a typed operation. The operation retains
bounded full native `before`/`after` nodes, stable ID/level boundaries and parent ID.
The writer proves the allowed operation from that exact baseline and current
structure; a queued document or return never authorizes arbitrary array/session
replacement. The first version inserts one plain paragraph or removes one leaf.
It refuses figure/structured-block deletion, final-paragraph deletion, child reparenting and invalid
nesting. Existing unsupported structures remain untouched. Numbering is derived.

Fresh IDs are captured once. Baseline/current nodes, retained comment anchors and
reattachment history, source session history and other saved review operations on
the same source reserve identities. Full captured-node strings, metadata and
serialized target size count against the 200,000-character proposal/state budget
and handling/privacy review; the strict schema bounds array lengths, metadata
strings and nesting. No new embedded resource payload is accepted. Existing
unrelated resource fields remain intact.

Structural acceptances use existing decisions, write intents, receipts, return
version 2 and supported workspace backups; older strict target readers reject the
unknown operation instead of silently applying part of it. Undo derives the exact
inverse node operation and verifies scoped paragraph changes. A candidate comment
restoration is allowed only when replaying the original operation recreates the
entire current discussion, including messages and anchor history. Rejection edits
no document content. Pending structures stay outside clean exports and templates.

The shared writer fences proposal creation, pending imports, accept/reject and
acceptance Undo/Redo with typed intents. Its conditional transaction checks the
latest native target and exact prior review state, then writes allowed source
changes, decision history and a `review-suggestion-write:<id>` receipt together.
A validated acceptance also promotes the existing native-text reader hint so reopening
does not canonicalize the accepted replacement. Proposal, import and rejection
operations cannot promote that hint or change other document metadata.
No APP-only action is acknowledged before its actual receipt commits. Stale group
members block the whole action. Interrupted recovery preflights every marker;
unknown or conflicting intent remains quarantined rather than becoming Saved.

Strict feedback-return version 2 adds explicit proposals to the version 1 return
fields. Returned suggestions remain pending until locally accepted. Handling and
privacy review includes emitted expected/proposed text, names and context, while
the trusted pin supplies the handling floor. Ordinary draft, share and template
transfers carry comments, but omit proposals and decisions. Feedback returns carry
proposals; full workspace backups retain local decisions and operation receipts.

Version 9 captures proposal state, operation receipts and saved documents in the
same read transaction. Restore requires intact baseline associations and exact
saved source revisions and never replaces different local review history. An
archived record with no saved source/copy is retained beside its pin and can be
restored without inventing a document, owner or reviewer link. Native baseline
re-export remains available after source deletion. Ordinary Undo remains in memory
and clears on activation/reload; recorded acceptance/reversal decisions remain
durable. Explicit baseline deletion also removes its proposals, decisions and
operation receipts, and removes review tags from the current Undo chain while
preserving ordinary text Undo.

An older on-device build can ignore new records and reader hints; keep a current
workspace backup before using an older build, as with review-comment compatibility.

**Delete review baseline** removes its pin, local copy links and return receipts
in one transaction. Editable documents and already downloaded files remain.
Attachment ownership is released; physical reclamation follows the workspace's
existing conservative collection policy. Resetting an active draft does not
remove independent review pins; clearing this site's browser data removes all of them.

### localStorage — session backstop and small stores

| Key | Written by | Purpose |
|-----|-----------|---------|
| `dondocs-document-session` | 2s-debounced autosave, flushed on `pagehide` | Crash backstop for the live document. Used by the first-load legacy migration and the forms-view resume hint. Deliberately **not** consulted on normal resume — it carries no document id, so after a document switch it can briefly describe a different document than `currentId`. |
| `dondocs_profiles`, `dondocs_user_templates`, `dondocs_snippets` | Zustand persist via `compressedLocalStorage` | Gzip-compressed. **Rethrows on quota** so the calling action can warn the user; every save path is wrapped in try/catch with a "storage is full" message. |
| `dondocs-batch-job` | Batch job persistence | Frozen source/row values, status and output references for reload recovery; output bytes live under `batch:<id>` in IndexedDB. Excluded from workspace backups. |
| `dondocs_ui`, `dondocs-onboarding`, `dondocs-forms` | Zustand persist via `safeLocalStorage` | **Swallows** write errors so a preference write can never crash boot — but records each write outcome per key (`lastWriteFailed`), available to storage feedback. Document Save acknowledgement requires an IndexedDB commit receipt, including for built-in forms. |

The two adapters have opposite quota philosophies on purpose: user-created
content (profiles, templates, clauses) must fail loudly; preferences must
never take the app down.

If a compressed payload is corrupt on read, the store falls back to defaults —
but the raw value is stashed under `<name>.corrupt` first, so the next persist
write can't destroy the only copy.

### sessionStorage — interrupted edits

`dondocs-interrupted-save` keeps a tab-local copy of an existing document's
pending edit when the page hides. It includes the document ID and the exact
registry record the edit started from. On reload, one IndexedDB transaction
compares that record and restores the edit only if it is still unchanged.
Recovery never recreates a deleted document or overwrites a newer stored record.
The copy remains available for retry if the recovery transaction fails.

This is a reload backstop, not a durable backup: session storage can be blocked,
full, or discarded when the tab closes. It does not merge concurrent edits or
recover a browser/process crash that never dispatches a page lifecycle event.
Wait for **Saved** before closing a tab and keep an external backup.

## The write path

```
keystroke → correspondence or active form editor (in-memory)
  ├─ 1.5s debounce → documentsStore.syncCurrent()
  │     content diff vs baseline → persistEntry()
  │        → conditional document write + owned commit receipt
  │        → Saving… / Saved / Couldn't save for that exact revision
  │        → BroadcastChannel (cross-tab Recents sync)
  │        → scheduleBackup() (1.5s debounce → synced backup file)
  │     throttled version-history snapshot (one per 3 min; Save forces one)
  └─ 2s debounce → session blob to localStorage

visibilitychange / pagehide → synchronous recovery copy + asynchronous registry flush
```

Invariants the write path maintains:

- **The document workspace owns writes.** Autosave (`syncCurrent`) and explicit Save enqueue owned revisions through `DocumentWrites`. A transaction compares the expected stored record before committing; only its matching receipt can acknowledge Saved.
- **Opening a document you don't touch must not churn it.** Promotion into
  Recents requires content drift from the document's baseline; a no-op sync is
  skipped; hydration-time normalization (see migrations) never bumps
  `updatedAt`.
- **Automatic promotion requires content drift.** An untouched starter stays out of Recents. Explicit Save can add a new draft even before it has meaningful content.
- **The save indicator reflects a committed revision**, not an in-memory record. Failed or conflicting writes remain failures until a real retry commits. If IndexedDB is unavailable, keep an external draft/backup; memory-only work is not acknowledged as a durable save.

## Resume

`init()` hydrates the registry from IndexedDB (all records + `currentId`),
then loads `docs[currentId]` — the registry entry is authoritative. If there is
no current document, the legacy single-session blob (pre-registry builds) is
folded into the registry as the first document; otherwise a fresh blank starts.

`init()` runs under a Web Lock (`dondocs-init`) so two tabs booting
simultaneously on a first post-upgrade load can't both fold the legacy session
into their own new id.

## Migrations

Migrations run locally and retain legacy sources until the corresponding records are durable.

**Legacy registry → IndexedDB** (`migrateLegacyRegistry`): the old
compressed-localStorage registry blob (`dondocs_documents`) is folded into
IndexedDB per record. A record is skipped if it's already in IndexedDB or in
the `legacyMigratedIds` ledger — the ledger is what keeps a document that
migrated and was then *deleted* from resurrecting on a retry. The blob is only
removed once every record is confirmed durable; a partial failure keeps it and
retries exactly the missing records on the next load. A stale legacy resume
pointer never overrides one the user has set since.

**FOUO → CUI portion markings**: FOUO was retired by DoDI 5200.48. Documents
persisted by older builds may still carry `portionMarking: 'FOUO'`; hydration
rewrites these to `CUI` in the stored registry record (same `updatedAt`, no
Recents re-sort), and every load path into the live editor
(`loadSharedSession`, `restoreSession`, `loadTemplate`) applies the same fold.

**Form library**: no database version or existing storage key changes. Generic
forms add an optional `genericForm` to document sessions, including the pinned
definition, answers, and rows. Existing letters retain their session shape. Built-in NAVMC drafts also use document identities in Recents; legacy buffers are migrated into saved records without discarding the old persisted values. Active form edits are captured in their owning document session. Object key order does not count as an edit.
A generic session can also be recovered from the localStorage backstop when
there is no matching registry document. An unreadable saved definition stays
in the library and backup; a failed open must never attach subsequent edits to
that record's ID. Portable template PDF bytes are retained as hash-keyed assets
in the existing IndexedDB attachment store; Cache Storage is an optional accelerator.
Current draft files and version 11 workspace backups embed the exact
required pages once in a bounded, SHA-256 verified resource manifest. Saved form
definitions and their history retain template ownership independently of the
installed catalog. Import does not register or replace a global form ID.

After restoring a backup on another device:

1. Current files validate their exact definition digest, complete page inventory,
   page hashes and PDF dimensions before writing any workspace records. All
   required pages must commit to IndexedDB and pass readback verification.
   Failed storage leaves the previous documents and answers unchanged.
2. Older files without template resources require an internet connection and
   **Save for offline use** for each saved form. This checks every template page
   against the revision saved with the document.
3. Export a PDF as a separate readable copy if needed. JSON preserves editable
   answers and current transfers also preserve blank template bytes; a filled PDF
   preserves rendered content.

If a referenced revision is no longer hosted, keep the JSON backup and ask the
site maintainer to restore that template revision for an older file. Do not substitute a newer
blank: its fields may be in different positions. Browser storage can be evicted,
so keep an external current draft or workspace backup containing the templates.

`capturePortableFormTemplates`, `validatePortableFormTemplates` and
`retainPortableFormTemplates` provide the same resource boundary for document
and package captures. A package must stage pages before publishing its revision,
and its retained definitions must participate in `idbFormDefinitions` and the
attachment ownership inventory before claiming long-term ownership. Template
attachment IDs are `form-template-<sha256>` and are validated before reuse;
ordinary attachment IDs use a separate namespace. Cache cleanup serializes with
template writes, keeps document/history owners and skips deletion when inventory
reads fail. Durable attachment ownership includes current drafts, Undo/Redo,
batch captures, saved user templates, persisted documents and history.


The startup NAVMC view hint cannot override a generic document resumed from
IndexedDB. Leaving a generic form detaches its document ID before subsequent
letter edits, including navigation through a built-in form. Draft imports apply
their document changes together; shared links and companion handoffs open under
a new ID after preserving the open document.

## Saved action package ownership

Action packages use namespaced `action-package:<id>` records in the existing
IndexedDB `app` store. Version 1 records contain stable package/member identities,
immutable revision lineage, ordered roles, source provenance, captured native
sessions, original asset manifests and append-only output artifacts. They do not
replace the document registry, native draft format or attachment store.

Each native member is captured through `capturedDocument` and the existing native
draft serializer. Its immutable draft attachment owns the complete native model
and embedded enclosure/figure/signature bytes. Form templates are retained as
separate exact assets; configured templates reuse the existing hash-derived
durable template attachments. The package's session projection must equal the
parsed captured draft. A source pointer supplies provenance only, never bytes.

Package commits validate digests, supported resource content and exact template
hashes/geometry, then compare metadata and the validated attachment records inside
one app/attachments transaction. A stale tab, quota abort or missing byte leaves
the earlier record usable. New captures stage attachments before publishing their
metadata; interrupted staging can leave unreferenced bytes but cannot claim a
complete revision. Every retained package revision roots its assets and form
definitions for collection. Unreadable/corrupt inventory aborts collection and
backup rather than treating it as empty.

Native working copies are separate ordinary library drafts. Their package binding
records the member and package revision being edited. Saving creates a child
package revision; adopting a source requires comparison with that exact source
session. A failed binding after a working draft was saved reports that separate
Recents copy for recovery. Imported package sources remain foreign and cannot
silently bind to coincidentally matching local IDs.

Assembly uses existing prepared export policy/privacy/native validation and
renderer ports. It never installs package data into the active editor to render.
Captured output stores its PDF bytes, SHA-256, physical member boundaries, numbering
plan, policy identity and renderer/build provenance. Existing artifacts are never
overwritten by a later rendering. Original signed PDFs are separate immutable
assets; combined output is explicitly an unsigned assembled derivative.

Portable package version 1 includes one selected revision with parent identity as
provenance, a shared bounded resource manifest and its exact retained artifacts.
Imports verify all required bytes before metadata publication and reject identity
collisions with different local content. Repeated intact imports are idempotent.
Workspace backup version 12 instead preserves complete package history, sharing
configured form template bytes with the version 11 template bundle. Restore
validates package resources before workspace writes and preserves conflicting
local histories. Package metadata installation can be partial across different
packages after a storage failure; restore reports that result and retains earlier
complete packages. Readers through backup version 11 reject version 12 backups.

## Multi-tab

These guards apply to tabs running the same document format. Before using new
generic forms, refresh older DonDocs tabs: a build from before the form library
does not understand `genericForm` and can discard it when rewriting a document.
Rolling back the app has the same limitation. Export a backup before rollback.

- Registry writes broadcast over a `BroadcastChannel` (`dondocs-docs`); other
  tabs mirror the change into their Recents list. The live editor is never
  touched by a broadcast — the tab you're typing in can't be clobbered.
- A tab only persists the current document when its live state differs from
  **its own baseline** (the state it last loaded or wrote). An idle tab whose
  registry entry moved ahead via another tab's save has nothing of its own to
  contribute, so its `pagehide` flush is a no-op instead of a stale overwrite.
  A stale conditional write reports a conflict instead of silently replacing the other tab's record. The pending revision is retained for recovery; concurrent edits are not automatically merged.
- `currentId` is origin-wide, so two tabs *can* have the same document open.
  The conditional-write guard prevents stale overwrites; a recovery copy preserves conflicting work for review.

## Backups

Backup export flushes pending edits from an initialized live document into the
registry before serializing it; it does not wait for the autosave debounce.

**Manual** (**Settings → Backup & restore → Download workspace backup**,
`src/lib/backup.ts`): an **unencrypted JSON** bundle (kind `dondocs-backup`).
Draft/backup downloads do not run the rendered-output pre-export PII/PHI review.
Base64 assets and compressed browser stores are not encryption.

| Included data | Restore policy |
|---|---|
| Saved document registry, including Trash and pinned form definitions/answers | Per-record merge; newer local `updatedAt` wins. Pending edits are flushed before comparing. |
| Pinned configured-form template pages in the current template bundle | Restore the verified blank PDFs alongside their definitions so the forms can render offline. The template bundle first shipped in backup version 11. |
| Profiles/signatures, snippets and user templates | Add missing entries; local entries win collisions. |
| Referenced enclosure/signature assets | Embedded base64; add IDs missing locally. |
| Per-document history | Merge validated snapshot rings, retaining the bounded history. |
| Live NAVMC buffers and included legacy form values/options | Apply included buffers/values. The two live NAVMC buffers are intentionally replaced; they have no per-draft timestamps. Older omitted options leave local values unchanged. |
| Unit routing overrides | Included incoming values win matching keys; local-only rules remain. |

Excluded: **batch jobs and generated results**, UI/onboarding preferences,
synced-backup file handles/permissions, and unrelated cached blank form PDFs.
Download batch files separately. A resource-free older backup can recover saved
form answers offline. To render those forms, reconnect and choose **Save for
offline use** to retrieve each exact pinned template revision, or restore a
complete current backup containing its verified blank PDFs. A legacy docs-only
`dondocs-library` file still restores.

Restore reports section/persistence failures and can be partial; retain the file,
review the result and retry failures. Newer in-memory document copies survive a
failed disk write. A newer-wins document merge is not a universal promise that
nothing in the workspace will be replaced. Full restore is separate from an app
update, which does not intentionally replace live NAVMC buffers.

**Synced backup file** (Chromium desktop): the user picks a file once; the
`FileSystemFileHandle` persists in IndexedDB and survives restarts. Every
registry save mirrors the **included-data bundle** — the same `dondocs-backup`
`buildBackup()` produces for the manual download, including enclosure bytes —
to that file (1.5s debounce), so a restore can recover the included stores and referenced assets. Active NAVMC and configured-form drafts autosave through the registry, so those saves also schedule the mirror. Changes confined to profiles, preferences, or dormant legacy buffers do not independently trigger a write; use a manual backup after those edits if no registry save occurs. (Each write re-serializes the account; with large enclosures
that base64 pass runs on every debounced save — acceptable off the critical
path, and a future optimization could diff attachments.) Browsers require a
fresh user gesture to re-grant write access after a restart — surfaced as
"Reconnect auto-backup" in Settings → Backup & restore.

Backup failure semantics:

- A failed account read **skips the write** — an incomplete/empty bundle is
  never mirrored over a good backup file, and "last backed up" is not advanced.
- A failed file write flips the status to `error`, shown in Settings → Backup & restore
  with a retry; later saves keep retrying, and a success self-heals back to
  `connected`. Permission loss shows `needs-permission` instead.

## Trash and batch retention

Trash retains the full document entry (`deletedAt`) and its history until the
user restores or permanently deletes it, or browser storage is lost. There is
no automatic age-based purge. Permanent deletion removes the record and its
snapshot ring; attachment collection is conservative and separately managed,
so this is not a secure-erasure guarantee. Backups include Trash.

Batch persistence is separate: `dondocs-batch-job` retains its frozen source,
rows and progress, and IndexedDB `app` entries `batch:<id>` hold results. Closing
the panel does not stop generation. Reload recovery can resume remaining work
from its source; it never substitutes the current editor. Starting **New batch**
clears the previous job/results. Neither job metadata nor output bytes are in
workspace backups. See the [batch walkthrough](USER_GUIDE.md#batch-generation).

## Version history

Snapshots accumulate per document in the `app` store (10 most recent):
throttled to one per three minutes during editing, forced on explicit Save.
Restore writes a safety snapshot of the current state first and **requires it
to commit** before anything is overwritten — if the safety copy can't be
written, nothing is restored and the modal says so.

## Failure surfacing

`probeStorageHealth()` classifies the situation after hydration settles, and
`StorageNotice` renders one dismissible strip per level:

| Level | Meaning |
|-------|---------|
| `ok` | Persistent storage granted (or nothing at risk yet). |
| `evictable` | IndexedDB works but browser retention policies can still clear local data. Shown once the user has documents to lose. |
| `unreadable` | The database opens but records cannot be read. Hydration reports the failure rather than treating it as an empty library, and backups refuse to run on incomplete reads. |
| `unavailable` | IndexedDB cannot be opened. Editing may continue in memory, but durable document Save is not acknowledged; export an external copy before leaving. |

The design rule behind all of it: **a durability claim in the UI must trace
back to a confirmed write, and a failure must be distinguishable from an empty
state.** Anything less turns the safety net into the failure mode.

## Test coverage

The contracts above are pinned by unit tests: `documentsDb.test.ts` (commit
semantics, snapshot ring + concurrent-add serialization),
`documentsStoreMigration.test.ts` (per-record retry, ledger, blob retention),
`documentsStore.statemachine.test.ts` (promotion, soft delete, stale-flush
guard), `documentsStore.hydrateMigration.test.ts` (FOUO fold without churn),
`storageReadFailure.test.ts` (failure ≠ empty at every consumer),
`restoreSnapshot.test.ts` (safety-snapshot precondition),
`storageSignals.test.ts` (write-outcome tracking, corrupt-payload stash), and
`backupStore.statemachine.test.ts` (permission + error transitions).
`formUpgrade.test.ts` covers old letters and built-in drafts, immediate backup
after an edit, and older-backup merging. `formSessionFallback.test.ts` covers
generic-session recovery without IndexedDB. `formUnreadableSave.test.ts`
checks that failed opens cannot overwrite the saved record.
`formMigrationAudit.test.ts` covers stale startup hints, navigation through
built-in forms, old NAVMC backups, external sessions, and pending edits during
restore (including failed writes). `HeaderDraftMigration.test.tsx` exercises
the draft-import UI and verifies that the previous letter stays unchanged.

These tests use isolated browser-storage fixtures. They do not inspect real
users' data or certify a running old service worker against the new build.

## Document signature assets

New signature uploads are committed to the IndexedDB attachments store before
being installed in a document. Correspondence saves and undo entries keep the
signature metadata, inline image bytes, and its `fileRef`; NAVMC signature blocks
keep both `image` and `imageRef`. Inline fallbacks let supported older tabs preserve
the image when their reader does not recognize the reference. Full backups include the
referenced assets, and portable draft files embed the resolved image bytes.
Share links omit signature images and device-local references.

Legacy inline images remain readable. A correspondence image is migrated only
after its asset write succeeds; failure retains the original inline value.
Profile defaults are copied when creating a new document or explicitly applying a
profile. Reopening a saved document never borrows a signature from the current
profile. If an older record omitted its signature, review and apply the appropriate
profile or reattach the image; its original signer cannot be inferred safely.
Legacy NAVMC inline images remain readable and new uploads use references.

Reference-only records from earlier builds receive inline fallbacks when their
assets can be read. This includes library records, checkpoints, profiles, built-in
form buffers, templates, and batch sources. Saves prepare an owned payload before
committing it, so the acknowledged receipt matches the stored representation.
Unreadable or missing assets retain their references for recovery; missing image
bytes cannot be reconstructed. A code rollback does not downgrade stored documents.

## Shared document format

Ordinary links use an additive `dondocs-share` envelope with `version: 1` and a
`documentKind` discriminator for correspondence, built-in forms, or configured
forms. The established document fields remain at the top level so earlier
document readers can process legacy copies. The inner reader rejects unknown
document envelope versions or a kind that does not match the contents before
opening a new document.

Links include form answers and repeated rows, but omit binary images and local
asset handles. Configured forms require access to their PDF templates. Very old
clients that lack the form reader must be updated to open those forms. A link is
a snapshot; subsequent sender edits do not change the recipient's document.

Share links have no server-side revocation or password-recovery service. In contrast to encrypted share payloads, portable draft and workspace-backup JSON is unencrypted; store and transfer those files according to their contents.

Optional expiration requires DonDocs 1.3.74 and the `dondocs-share` version 3 envelope: `{ kind, version, documentKind, expiresAt, session }`. The complete envelope, including the deadline, is compressed and authenticated inside the password-encrypted payload. `expiresAt` is a positive safe integer of UTC milliseconds since the Unix epoch, no greater than the JavaScript Date limit (8,640,000,000,000,000). The recipient rejects the link when `Date.now() >= expiresAt`, after decryption and again immediately before opening the reviewed copy. A missing, malformed, expired or unsupported expiration envelope is rejected before changing document stores; an invalid device clock is also rejected. The UI offers one hour, 24 hours or seven days from generation, plus the unchanged no-expiration default.

Version 3 nests the document under `session` rather than leaving required document fields at the top level. Version 1/2 envelope readers reject the unsupported version; earlier flat-session readers fail required document validation instead of silently dropping the deadline. No separate `minReader` field is used. Deadlines on legacy, version 1/2 or draft envelopes are rejected by current readers. Without expiration, ordinary and comment-bearing shares keep versions 1 and 2 respectively. The nested document uses the same form, review-model and asset-projection validation as other shares.

Expiration is an import check based on the recipient’s local clock. There is no trusted time server, hosted revocation, deletion of already imported copies, or protection against a password holder extracting the plaintext independently. Changing the device clock or using a modified reader can bypass this client check. Imported documents have no continuing expiration policy.

### Encrypted share transport

New document and action package shares use a `v2.` token prefix followed by
unpadded base64url of the 16-byte salt, 12-byte IV, and AES-256-GCM ciphertext
with its 16-byte tag. The prefix is authenticated as additional data. Version 2
uses a fixed 600,000 PBKDF2-HMAC-SHA256 iterations. Tokens cannot supply their
own iteration counts. The token works in either an `s=` URL fragment or the
existing version 1 encrypted-share JSON file wrapper. Recipients need a client
that supports this token format to open newly issued copies.

Previously issued unprefixed tokens still open with 120,000 PBKDF2-HMAC-SHA256
iterations, including those that stored raw JSON instead of compressed JSON.
The token prefix determines which parameters the reader uses. An unsupported
version is rejected, and authentication failure ends the attempt.

### Encrypted action package format

DonDocs 1.3.99 adds an authenticated inner envelope
`{ kind: "dondocs-action-package-share", version: 1, expiresAt?, package }`.
`package` is the existing portable package version 1 payload for exactly one
selected revision, with its original resources and retained PDF bytes. The
existing PBKDF2/AES-GCM share codec, `s=` URL fragment and encrypted-file wrapper
`{ kind: "dondocs-encrypted-share", version: 1, payload }` are reused. Native
document share formats and plain portable imports remain supported. Older readers
without package dispatch reject these envelopes rather than opening a draft.

Decryption validates every required asset and presents package members, privacy
findings and markings before installation. No package metadata is published until
explicit approval; cancellation, expiry, stale policy or failed storage preserves
previous complete records. Expiry and current resolved deployment policy are
checked again inside the final package metadata transaction. This uses the same
cached runtime configuration as the export policy resolver; it does not promise a
new network lookup. Source provenance remains foreign on import. The active
native document is untouched and the installed package opens in Packages.

Passwords, decrypted review captures and encrypted delivery tokens remain in
memory. Once approved, the package is stored normally in the local IndexedDB
workspace; it is not encrypted at rest. The sender must re-review if the saved
package or policy changes before copying or downloading. Links are capped at
8,000 characters with an encrypted-file fallback. Existing 100 MB portable JSON,
110 MB expanded plaintext and 140 MB encrypted payload bounds apply; the file
wrapper allows another 1,024 bytes. Resource limits also apply before metadata
installation. New encrypted package reviews use a cancellable PDF reader with
500-page, 200,000-text-item, two-million-character and 45-second bounds per file;
failed or incomplete inspection blocks preparation. The authenticated optional
deadline uses the same local-clock
boundary as native shares and cannot revoke already opened copies.

## Review comment reader compatibility

Document and field comments use the optional `reviewComments` model, version 1. Comment-bearing shares require the `dondocs-share` envelope version 2; comment-bearing draft files use `dondocs-draft` version 2. Older envelope readers reject those copies instead of opening an incomplete review. Drafts and shares without comments retain their existing versions.

Paragraph comments require review model version 2 and DonDocs 1.3.72 or later. Current readers accept review model versions 1, 2 and 3, but version 1 cannot contain paragraph anchors. The share/draft envelopes and backup version stay the same as other comment-bearing copies; unsupported nested review models are rejected before changing the current draft.

Selected-text comments require review model version 3 and DonDocs 1.3.106 or later. A range stores its paragraph identity, document type, immutable original paragraph context and UTF-16 offsets on complete grapheme boundaries. Optional tracking records the exact current paragraph context and offsets after a supported outside edit. Changes within or at the selection boundary, ambiguous edits and unsupported content detach the range rather than searching for matching words. Deliberate reattachment retains the previous range in bounded `anchorHistory`; privacy scans include original, tracked and earlier contexts. All retained text counts toward the existing comment budget. If an outside edit would exceed that budget, the range detaches with its previously valid context. Model versions 1 and 2 cannot contain ranges or reattachment history. Unknown newer review versions are rejected. New selected discussions in a feedback return must match the exact reviewed baseline; reviewer-supplied tracking never authorizes attachment in the owner’s draft. Changed owner paragraphs keep those new discussions detached for deliberate review.

Native `Paragraph.id` values identify actual editing nodes independently of publication cross-reference labels. Missing legacy IDs migrate at ingestion and are saved without changing library timestamps. Existing IDs survive edits, moves and history; genuinely new, split, duplicated and template-created nodes receive fresh IDs. Detached comment target IDs are reserved during migration. A comment is never recovered by matching paragraph text or its former position. Paragraph IDs are hidden metadata, excluded from clean output and text substitution.

Workspace backups containing comments in documents, trash, version history, or captured templates use backup version 6; other backups remain version 5. Comment-bearing library exports use library version 2. Current readers accept supported older formats and validate review schemas before restoring records or assets. An unsupported review version is an error, not a request to discard notes.

These comment formats require DonDocs 1.3.71 or later. Earlier tabs and code rollbacks can still drop unknown fields when reading an on-device session; changing the new code cannot repair an older reader. Keep a current-version workspace backup before using an older build. Portable draft and backup JSON remains unencrypted; encrypted sharing protects the payload with the supplied password.


## Package citation identities

A saved package revision may carry version-1 `citations` metadata. Its bounded
target registry contains durable IDs, member/revision bindings, list positions
and item hashes. Links contain target IDs and supported paragraph text/header
anchors with UTF-16 ranges and full-field/selection hashes. It duplicates no
native text or filenames. References and native enclosures cannot bind another
member's local list. Package enclosure identities bind the captured member
revision and fingerprint separately from its current derived number.

`reviseActionPackage` carries the registry into new revisions without changing old
revisions. Missing or changed bindings remain as tombstones, never resolved by
title, text similarity or a newly occupied list position. Explicit linking checks
the current literal against the intended target's label. Registry and link saves
use existing asset validation and the package compare-and-swap transaction.
Aborted or stale writes preserve the previous record. Selected-revision transfer,
backup and duplication preserve this metadata through the shared package schema;
foreign source bindings retain their existing lack of local authority.


## Linked citation reorder commits

Reorder previews keep a private copy of the selected record, known member/list
permutation, expected source ranges and policy identity. Public preview objects
cannot supply replacement operations. No package or asset is written by preview.
The shared citation writer applies only text/header changes and known list
permutations to hydrated package inputs, preserving embedded originals and images.
Changed native members are recaptured through existing asset staging; unchanged
members retain their original assets. Stable link/target IDs are rebound only
through the reviewed permutation and exact rewritten occurrences, never text search.

The final save creates one new revision. Asynchronous policy resolution precedes
the final inventory check; current policy, cancellation and owner validity are
checked again inside the existing IndexedDB compare-and-swap callback. A failed
capture, quota error, stale record or invalid binding leaves the previous record
and all retained historical outputs usable. Staged orphan bytes remain subject
to the normal attachment lifetime and collection rules.

### Citation repairs and readiness

Citation repair previews are memory-only capabilities bound to a captured package
record, its sequence, and the deployment policy. Saving uses the shared staged
citation writer and checks cancellation, ownership, live policy and the final
compare-and-swap boundary. Modified native members are recaptured from hydrated
inputs so embedded PDF/image bytes remain present. Metadata and content are
published together in a new package revision; earlier revisions are immutable.

Repairing one link to a replacement target selects that target's existing or new
identity. It does not redirect another link using the old target identity.
Unresolved historical bindings remain as tombstones. Discard removes a link only;
it does not validate the remaining literal text. Unused targets may be removed,
but targets still referenced by links are rejected. Tracked stale/missing links
block assembly, while unlinked literal citations remain a separate manual check.


Structural reconciliation stores the exact current `structure` target in an accepted manual suggestion resolution, alongside its readable `expectedCurrent` and `value`. The immutable proposal continues to describe the reviewed baseline. Resolution targets must derive from current nodes and the original operation kind, identities, parent and explicit parameters; only a split can select a new current split boundary. The scoped writer recomputes this derivation before acceptance, and tagged history reverses the accepted current target rather than replaying an obsolete baseline snapshot. Full nested targets participate in size and handling checks. Existing source ownership, CAS, active-round, receipt and atomic rollback gates apply. No pending resolution metadata enters clean document exports.


### Captured redline PDF

The redline PDF uses the existing decision-summary capture and its retained-content
marking/privacy gate. Its detached rendering view owns the reviewed baseline,
current serialized draft, suggestion/decision state and discussions before
asynchronous policy and rendering work. Only the prepared PDF bytes feed preview
and download; acknowledgement never causes another capture. The source document,
clean compiled output, review records and resource handles are not mutated.

Before delivery, the exporter checks the issued document target and re-reads the
same round and feedback, comparing lifecycle, owner, exact current payload and
suggestion state to the capture. Serialization timestamps are excluded from that
freshness comparison. One readonly IndexedDB transaction checks the saved document, round, feedback and
review-copy link together; synchronous canonical comparisons and the document edit
sequence guard the final delivery boundary. Current deployment policy is applied to the same capture.
Cancellation and component/document disposal invalidate in-flight generations and
release preview URLs. Preview bytes remain transient and are not persisted.

Browser canvas embeds shaped Unicode line appearances. A small Type3 text mapping
preserves complete graphemes for search/copy without a font download. Text with both writing directions
wraps at direction transitions to keep logical copy order deterministic; ordinary PDF linewrap/trailing whitespace may
be normalized by readers. Font fallback
is local to PDF preparation; the resulting PDF does not need the reader's fonts.
Missing-glyph checks and explicit unsupported-character errors fail closed. ASCII
uses existing PDF standard fonts with unkerned advance bounds. Grapheme wrapping,
page, character, raster-pixel and byte limits bound this derivative independently
of the existing transfer quotas. Each wrapped line is limited to 1,024 UTF-16 units
before width measurement, so zero-advance characters and oversized clusters cannot
cause unbounded shaping work. Longer paragraphs still wrap normally; a line that
reaches this limit produces an explicit decision-summary HTML recovery message
without changing the source text. This is not a tagged-PDF/PDF-UA implementation.

## Rich Word import resources

Native body tables, body-image placement/alternatives and retained Word originals use draft version 4, ordinary share version 5, asset share version 6 and workspace backup version 14. Existing documents without this content retain their previous envelopes. Readers that do not support these versions reject them rather than silently dropping rich content. Older code reading on-device sessions can still lose unfamiliar fields; retain a current complete backup before opening an older build.

The original Word resource has its own local attachment reference, byte length, SHA-256 and bounded source-text inventory. Complete draft and asset transfers include its bytes; ordinary shares remove local handles. Import validates complete resources before committing the document and attachments together. Garbage collection and workspace backup follow references in saved documents, history and package content. Reusable package templates strip historical Word originals while retaining deliberate native content. See [Word imports](WORD_IMPORT.md) for the user-visible boundary.

### Returned Word review originals

A review-return receipt may carry `wordSource` metadata with a required attachment reference. These source bytes are committed before the receipt/document write; the receipt stays atomic with the imported discussions or proposals. The original is a separate GC root and does not become a draft enclosure or replace `formData.wordSource`. Failed/cancelled imports do not install a return receipt. A full workspace backup containing these receipts uses version 17, includes the exact files, and validates the source digest/text before restoring records. An ordinary draft, feedback-return JSON or public reviewer copy does not contain this history. Older receipts remain valid without an original.
