import { openAddDocuments, openPackageWorkspace, newPackage, packageSection, choosePackageById, preparePackageExport, packageHeading } from './_helpers/packageWorkspace';
import { test, expect, type Locator, type Page, type BrowserContext } from "@playwright/test";
import { capturePackageDocument } from "../_helpers/capturePackageDocument";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

test.use({ serviceWorkers: "block", actionTimeout: 15_000 });
test.setTimeout(120_000);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
async function appearance(context: BrowserContext, theme: string) {
  await context.addInitScript(value => {
    localStorage.setItem("browser-test-visitor", "returning");
    localStorage.setItem("dondocs_ui", JSON.stringify({ version: 1, state: { theme: value, editorLayout: "focused" } }));
  }, theme);
}
async function openDisclosure(dialog: Locator, title: RegExp) {
  const summary = dialog.locator('details > summary').filter({ hasText: title });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open)) await summary.click();
}

async function openCitations(dialog: Locator) {
  await packageSection(dialog, 'Documents');
  await openDisclosure(dialog, /^Supporting files and document relationships$/);
  const region = dialog.getByRole('region', { name: 'Package citation identities', exact: true });
  await expect(region).toBeVisible();
  return region;
}
async function originalPdf(text: string) {
  const pdf = await PDFDocument.create(), page = pdf.addPage();
  page.drawText(text, { x: 50, y: 700, font: await pdf.embedFont(StandardFonts.Helvetica), size: 12 });
  return Buffer.from(await pdf.save());
}
async function exportPackage(page: Page) {
  const modal = page.getByRole("dialog", { name: "Action packages", exact: true });
  await preparePackageExport(modal, 'editable', false);
  await expect(modal).toHaveAttribute("aria-busy", "false", { timeout: 90_000 });
  await expect(modal.getByRole('button', { name: 'Download editable package', exact: true })).toBeEnabled();
  if (await modal.getByRole("checkbox", { name: /^I reviewed every included member/ }).isVisible()) await modal.getByRole("checkbox", { name: /^I reviewed every included member/ }).check();
  const pending = page.waitForEvent("download", { timeout: 90_000 });
  await modal.getByRole("button", { name: "Download editable package", exact: true }).click();
  return readFile((await (await pending).path())!);
}

for (const theme of ["light", "dark", "classic"]) {
  test(`package citation identities survive reorder reload and fresh-browser transfer in ${theme}`, async ({ page, context, browser, baseURL }, info) => {
    await appearance(context, theme);
    await page.goto("/");
    const subject = `CITATION TRAINING ${theme}`;
    await page.getByLabel("Import draft file", { exact: true }).setInputFiles({ name: "synthetic-citation-letter.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      documentMode: "custom", documentCategory: "correspondence", docType: "naval_letter",
      formData: { subject, unitLine1: "FICTIONAL TRAINING UNIT", from: "Training Office", to: "Training Officer", date: "15 Nov 26", ssic: "1000", serial: "001", classLevel: "unclassified", sigFirst: "Alex", sigLast: "Example" },
      paragraphs: [{ id: "browser-citation-body", text: "Follow reference (a) for this fictional training action.", level: 0 }],
      references: [{ letter: "a", title: "Training reference alpha" }, { letter: "b", title: "Training reference beta" }], enclosures: [], copyTos: [], distributions: [],
    })) });
    await page.getByRole("button", { name: "Open as new document", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Review draft", exact: true })).toBeHidden();
    let modal = await openPackageWorkspace(page);
    await newPackage(modal);
    await modal.getByRole("textbox", { name: "Package name", exact: true }).fill(`Citation action ${theme}`);
    await modal.getByRole("button", { name: "Create package", exact: true }).click();
    await capturePackageDocument(modal, false);
    await expect((await packageHeading(modal, `1. ${subject}`))).toBeVisible();
    const signed = await originalPdf("SYNTHETIC SIGNED ORIGINAL - PRESERVE EXACT BYTES");
    await openAddDocuments(modal);
    await modal.getByLabel("New member role", { exact: true }).selectOption("enclosure");
    await modal.getByRole("checkbox", { name: "Uploaded original is signed (preserve unchanged)", exact: true }).check();
    await modal.getByLabel("Add original PDF", { exact: true }).setInputFiles({ name: "signed-training.pdf", mimeType: "application/pdf", buffer: signed });
    await expect((await packageHeading(modal, "2. signed-training.pdf"))).toBeVisible();
    await openAddDocuments(modal);
    await expect(modal.getByRole("checkbox", { name: "Uploaded original is signed (preserve unchanged)", exact: true })).not.toBeChecked();
    await modal.getByLabel("Add original PDF", { exact: true }).setInputFiles({ name: "support-two.pdf", mimeType: "application/pdf", buffer: await originalPdf("SYNTHETIC SECOND SUPPORT") });
    await expect((await packageHeading(modal, "3. support-two.pdf"))).toBeVisible();
    const citations = await openCitations(modal);
    await citations.getByRole("button", { name: "Identify current references and enclosures", exact: true }).click();
    await expect(citations.getByText("4 identified targets · 0 linked citations", { exact: true })).toBeVisible();
    await citations.getByLabel("Citation occurrence", { exact: true }).selectOption("0");
    await citations.getByLabel("Citation target", { exact: true }).selectOption({ label: `${subject} · reference (a): Training reference alpha` });
    await citations.getByRole("button", { name: "Save citation link", exact: true }).click();
    await expect(citations.getByText("4 identified targets · 1 linked citations", { exact: true })).toBeVisible();
    const before = JSON.parse((await exportPackage(page)).toString("utf8"));
    const member = modal.getByRole("listitem").filter({ has: (await packageHeading(page, "3. support-two.pdf")) });
    await member.getByRole("button", { name: "Move up", exact: true }).click();
    await openCitations(modal);
    const reorder = modal.getByRole("region", { name: "Citation reorder review", exact: true });
    await expect(reorder).toBeVisible();
    await reorder.getByRole("checkbox", { name: /^I reviewed the proposed order/ }).check();
    await reorder.getByRole("button", { name: "Save reviewed citation reorder", exact: true }).click();
    await expect((await packageHeading(modal, "2. support-two.pdf"))).toBeVisible();
    const portable = await exportPackage(page), packet = JSON.parse(portable.toString("utf8"));
    const revision = packet.package.revisions[0];
    expect(revision.citations).toEqual(before.package.revisions[0].citations);
    const signedMember = revision.members.find((value: { label: string }) => value.label === "signed-training.pdf");
    const entry = packet.portableResources.entries.find((value: { path: string }) => value.path === `assets/${signedMember.original.id}`);
    expect(sha(Buffer.from(entry.data, "base64"))).toBe(sha(signed));
    await page.reload();
    modal = await openPackageWorkspace(page);
    await choosePackageById(modal, packet.package.id);
    const restoredCitations = await openCitations(modal);
    await expect(restoredCitations.getByText("4 identified targets · 1 linked citations", { exact: true })).toBeVisible();
    await expect(restoredCitations.getByRole("list", { name: "Linked citation occurrences" })).toContainText("reference (a): Training reference alpha · current");
    const fresh = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: page.viewportSize() ?? undefined });
    try {
      await appearance(fresh, theme);
      const receiver = await fresh.newPage(); await receiver.goto("/");
      const received = await openPackageWorkspace(receiver);
      await newPackage(received);
      await openDisclosure(received, /^Saved templates and imports$/);
      const imported = received.getByLabel("Import editable package", { exact: true });
      await expect(imported).toBeEnabled();
      await imported.setInputFiles({ name: "citation-action.dondocs-package.json", mimeType: "application/json", buffer: portable });
      const receivedCitations = await openCitations(received);
      await expect(receivedCitations.getByText("4 identified targets · 1 linked citations", { exact: true })).toBeVisible();
      const returned = JSON.parse((await exportPackage(receiver)).toString("utf8"));
      expect(returned.package.revisions[0].citations).toEqual(revision.citations);
      const returnedEntry = returned.portableResources.entries.find((value: { path: string }) => value.path === entry.path);
      expect(sha(Buffer.from(returnedEntry.data, "base64"))).toBe(sha(signed));
      await info.attach("citation-roundtrip", { body: JSON.stringify({ theme, packageId: packet.package.id, citations: revision.citations, signedOriginalSha256: sha(signed) }, null, 2), contentType: "application/json" });
      await info.attach("citation-workspace", { body: await receiver.screenshot(), contentType: "image/png" });
    } finally { await fresh.close(); }
  });
}
