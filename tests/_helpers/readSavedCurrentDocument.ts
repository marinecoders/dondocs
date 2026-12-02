import type { Page } from '@playwright/test';
import type { DocumentEntry } from '@/stores/documentsStore';

export async function readSavedCurrentDocument(page: Page): Promise<DocumentEntry['session'] | undefined> {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dondocs');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<DocumentEntry['session'] | undefined>((resolve, reject) => {
        const transaction = database.transaction(['app', 'documents'], 'readonly');
        transaction.onabort = () => reject(transaction.error);
        const current = transaction.objectStore('app').get('currentId');
        current.onsuccess = () => {
          const id = current.result?.value;
          if (!id) { resolve(undefined); return; }
          const document = transaction.objectStore('documents').get(id);
          document.onsuccess = () => resolve(document.result?.session);
        };
      });
    } finally {
      database.close();
    }
  });
}
