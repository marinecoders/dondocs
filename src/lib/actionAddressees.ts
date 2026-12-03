import type { DocumentData, Distribution } from '@/types/document';

export function actionAddresseeLines(value: string | undefined): string[] {
  return (value ?? '').split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
}

/** Chapter 8 permits up to four individual To addressees. A collective To line
 * can coexist with an explicit Distribution list. */
export function routeActionAddressees<T extends {
  docType: string; formData: Partial<DocumentData>; distributions: Distribution[];
}>(store: T): T {
  if (store.docType !== 'multiple_address_letter') return store;
  const addressees = actionAddresseeLines(store.formData.to);
  if (addressees.length <= 4) return store;

  const existing = new Set(store.distributions.map(recipient => recipient.text.trim()));
  return {
    ...store,
    formData: { ...store.formData, to: '' },
    distributions: [
      ...addressees.filter(text => !existing.has(text)).map(text => ({ text })),
      ...store.distributions,
    ],
  };
}
