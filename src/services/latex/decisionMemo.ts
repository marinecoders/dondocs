/** The Chapter 10 decision block is for one addressee. */
export function decisionMemoAddressee(to?: string): string | undefined {
  const recipients = to?.split(/\r?\n/).map(line => line.trim()).filter(Boolean) ?? [];
  return recipients.length === 1 ? recipients[0] : undefined;
}
