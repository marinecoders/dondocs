import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { createBlankSession, getSavedSession } from '@/stores/documentStore';
import { flushDocumentWrites, useDocumentsStore } from '@/stores/documentsStore';
import { idbGetAllDocuments, idbSetCurrentId, type StoredDocument } from '@/lib/documentsDb';
import { WRITE_JOURNAL_KEY } from '@/lib/documentWrites';
import { STORAGE_KEYS } from '@/lib/constants';

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.removeItem(STORAGE_KEYS.DOCUMENT_SESSION);
  useDocumentsStore.setState({ hydrated: false, currentId: null, docs: {}, trash: {}, baseline: null });
});

it.each(['same', 'other', 'legacy'] as const)('only deduplicates a fallback with a proven %s owner', async owner => {
  const id = crypto.randomUUID();
  const session = createBlankSession();
  session.formData.subject = 'FIRST SAVE RECOVERY';
  const record: StoredDocument = { id, meta: { id, title: 'FIRST SAVE RECOVERY', docType: 'naval_letter', updatedAt: 1 }, session };
  await idbSetCurrentId(null);
  sessionStorage.setItem(WRITE_JOURNAL_KEY, JSON.stringify([{ before: null, versions: [record] }]));
  localStorage.setItem(STORAGE_KEYS.DOCUMENT_SESSION, JSON.stringify({
    ...session, recoveryDocumentId: owner === 'same' ? id : owner === 'other' ? crypto.randomUUID() : undefined,
  }));
  expect(getSavedSession()).not.toHaveProperty('recoveryDocumentId');

  await useDocumentsStore.getState().init();
  await flushDocumentWrites();
  expect(useDocumentsStore.getState().recoveryCount).toBe(owner === 'same' ? 0 : 1);
  expect((await idbGetAllDocuments())?.find(draft => draft.id === useDocumentsStore.getState().currentId)?.session.formData.subject)
    .toBe('FIRST SAVE RECOVERY');
});

it.each([true, false])('recovers after the write journal was already consumed (known first save: %s)', async interruptedFirstSave => {
  const id = crypto.randomUUID();
  const session = createBlankSession();
  session.formData.subject = 'RELOAD BETWEEN RECOVERY CHECKPOINTS';
  const after: StoredDocument = { id, meta: { id, title: session.formData.subject, docType: 'naval_letter', updatedAt: 1 }, session };
  await idbSetCurrentId(null);
  sessionStorage.setItem('dondocs-recovery-copies', JSON.stringify([{ copyId: crypto.randomUUID(), after, interruptedFirstSave }]));
  localStorage.setItem(STORAGE_KEYS.DOCUMENT_SESSION, JSON.stringify({ ...session, recoveryDocumentId: id }));

  expect(await useDocumentsStore.getState().init()).toBe(true);
  await flushDocumentWrites();
  expect(useDocumentsStore.getState().recoveryCount).toBe(interruptedFirstSave ? 0 : 1);
  expect((await idbGetAllDocuments())?.find(draft => draft.id === useDocumentsStore.getState().currentId)?.session.formData.subject)
    .toBe(session.formData.subject);
});
