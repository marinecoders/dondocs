import { openAddDocuments, expectSelectedPackageMemberKind, openPackageDisclosure, openPackagePreparation, packageHeading, inspectPackageMember, expandPackageTools, newPackage, showPackageLibrary, packageSection, packageVersion, selectedPackageId, choosePackageById, versionCount, preparePackageExport, downloadPackageExport, openPackageWorkspace } from './_helpers/packageWorkspace';
import { capturePackageDocument } from '../_helpers/capturePackageDocument';
import { test, expect, type Page, type BrowserContext, type Locator } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { prepareOfflineApp } from "../_helpers/prepareOfflineApp";
import { DISCREPANCY_NOTICE, MI_REPORTING } from "../../src/data/techpub/sections";

test.use({ serviceWorkers: "block", actionTimeout: 15_000 });
test.setTimeout(180_000);
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
async function appearance(context: BrowserContext, theme: string) {
  await context.addInitScript((value) => {
    localStorage.setItem("browser-test-visitor", "returning");
    localStorage.setItem(
      "dondocs_ui",
      JSON.stringify({
        version: 1,
        state: { theme: value, editorLayout: "focused" },
      }),
    );
  }, theme);
}
async function packages(page: Page) {
  return openPackagePreparation(page);
}
async function importDraft(page: Page, value: unknown) {
  await page.getByLabel("Import draft file", { exact: true }).setInputFiles({
    name: "training-source.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await page.getByRole("button", { name: "Open as new document", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Review draft", exact: true })).toBeHidden();
}
async function actions(page: Page, name: string | RegExp) {
  await page.getByRole("button", { name: "Document actions", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: typeof name === "string" }).click();
}
async function workspace(page: Page, name: string) {
  const label = new RegExp(
    `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`,
  );
  const drawer = page.getByRole("dialog", { name: "Documents", exact: true });
  if (!(await drawer.isVisible()))
    await page.getByRole("button", { name: "Open workspace", exact: true })
      .or(page.getByRole("button", { name: label }))
      .first().click();
  if (await drawer.isVisible())
    await drawer.getByRole("button", { name: label }).click();
}
async function editField(field: Locator, before: string, value: string) {
  await expect(field).toHaveValue(before);
  // Click establishes visible native focus after a dialog or document handoff.
  await field.click();
  await expect(field).toBeFocused();
  await field.fill(value);
  await expect(field).toHaveValue(value);
}
async function approve(page: Page, button: string) {
  const modal = page.getByRole("dialog", {
    name: "Action packages",
    exact: true,
  });
  if (await modal.getByRole("checkbox", { name: /^I reviewed every included member/ }).isVisible()) await modal.getByRole("checkbox", { name: /^I reviewed every included member/ }).check();
  await modal.getByRole("button", { name: button, exact: true }).click();
}
async function download(page: Page, prepare: string, deliver: string) {
  return downloadPackageExport(page, page.getByRole('dialog', { name: 'Action packages', exact: true }), prepare, deliver, false);
}
async function text(bytes: Uint8Array) {
  const pdf = await getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
  }).promise;
  try {
    const pages: string[] = [];
    for (let index = 1; index <= pdf.numPages; index++)
      pages.push(
        (await (await pdf.getPage(index)).getTextContent()).items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" "),
      );
    return pages;
  } finally {
    await pdf.destroy();
  }
}
async function originalPdf() {
  const pdf = await PDFDocument.create(),
    page = pdf.addPage([612, 792]);
  page.drawText("SYNTHETIC ORIGINAL - RETAIN EXACT BYTES", {
    x: 50,
    y: 730,
    font: await pdf.embedFont(StandardFonts.Helvetica),
    size: 14,
  });
  return Buffer.from(await pdf.save());
}

for (const theme of ["light", "dark", "classic"]) {
  test(`saved package owns revisions, source adoption, signed originals and exact offline output in ${theme}`, async ({
    page,
    context,
    browser,
    baseURL,
  }, info) => {
    // Leave time for the imported context to close after the full round trip.
    if (theme === "classic" && info.project.name === "webkit") info.setTimeout(240_000);
    await appearance(context, theme);
    await page.goto("/");
    const source = {
      documentMode: "custom",
      documentCategory: "correspondence",
      docType: "naval_letter",
      formData: {
        subject: `TRAINING SOURCE ${theme}`,
        unitLine1: "FICTIONAL TRAINING UNIT",
        from: "Training Office",
        to: "Training Officer",
        date: "14 Nov 26",
        ssic: "1000",
        serial: "001",
        classLevel: "unclassified",
        sigFirst: "Alex",
        sigLast: "Example",
      },
      paragraphs: [
        {
          id: "package-body",
          text: "Fictional package content. See enclosure (1).",
          level: 0,
        },
      ],
      references: [],
      enclosures: [],
      copyTos: [],
      distributions: [],
    };
    await importDraft(page, source);
    let modal = await packages(page);
    await modal.getByRole("textbox", { name: "Package name", exact: true })
      .fill(`Training action ${theme}`);
    await modal.getByRole("button", { name: "Create package", exact: true }).click();
    await capturePackageDocument(modal);
    // Observe the captured revision before continuing while the initial preview
    // may still be compiling, using the same budget as package actions.
    await expect(
      modal.getByRole("heading", {
        name: `1. TRAINING SOURCE ${theme}`,
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    const original = await originalPdf();
    await openAddDocuments(modal);
    await modal.getByLabel("New member role", { exact: true }).selectOption("enclosure");
    await modal.getByRole("checkbox", { name: "Uploaded original is signed (preserve unchanged)", exact: true }).check();
  await packageSection(modal, 'Documents');
    await modal.getByLabel("Add original PDF", { exact: true }).setInputFiles({
      name: "signed-original.pdf",
      mimeType: "application/pdf",
      buffer: original,
    });
    await expectSelectedPackageMemberKind(modal, 'Marked signed · original PDF');
    await preparePackageExport(modal, 'pdf', false);
    await expect(modal.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
    await approve(page, "Download PDF");
    await expect(modal.getByRole("status").filter({ hasText: "PDF downloaded. A copy is kept with this version." })).toContainText(
      "PDF downloaded. A copy is kept with this version.",
      { timeout: 60_000 },
    );
    await expect(
      modal.getByRole("region", { name: "Retained package PDF", exact: true })
        .locator('[data-pdf-layer="active"] canvas')
        .first(),
    ).toBeVisible();
    const retained = await download(
        page,
        "Download retained PDF",
        "Download reviewed retained PDF",
      ),
      rendered = await text(retained);
    expect(rendered).toHaveLength(2);
    expect(rendered[0]).toContain("Fictional package content");
    expect(rendered[1]).toContain("SYNTHETIC ORIGINAL");
    expect(rendered[1]).toContain("Enclosure (1)");
    const portable = await download(
        page,
        "Export editable package",
        "Download editable package",
      ),
      packet = JSON.parse(portable.toString("utf8"));
    expect(packet.package.revisions).toHaveLength(1);
    const selected = packet.package.revisions[0],
      output = selected.outputs[0];
    expect(output.asset.sha256).toBe(sha(retained));
    expect(
      output.boundaries.map(
        (boundary: { startPage: number; pageCount: number }) => [
          boundary.startPage,
          boundary.pageCount,
        ],
      ),
    ).toEqual([
      [1, 1],
      [2, 1],
    ]);
    const originalEntry = packet.portableResources.entries.find(
      (entry: { path: string }) =>
        entry.path === `assets/${selected.members[1].original.id}`,
    );
    expect(Buffer.from(originalEntry.data, "base64")).toEqual(original);
    await writeFile(info.outputPath(`retained-${theme}.pdf`), retained);
    await info.attach("retained-pdf", {
      body: retained,
      contentType: "application/pdf",
    });
    // Native editing creates an ordinary, separately named working copy.
    await inspectPackageMember(modal, selected.members[0].id);
    await modal.getByRole("button", { name: "Edit document", exact: true }).click();
    await expect(page.getByRole("button", { name: "Back to package", exact: true })).toBeVisible();
    await page.getByLabel("Document section", { exact: true }).selectOption("addressing");
    const workingSubject = page.getByRole("textbox", {
      name: "Subject",
      exact: true,
    });
    await editField(
      workingSubject,
      `TRAINING SOURCE ${theme}`,
      `WORKING COPY ${theme}`,
    );
    await page.getByRole("button", { name: "Back to package", exact: true }).click();
    await inspectPackageMember(modal, selected.members[0].id);
    await openPackageDisclosure(modal.locator(`[id="package-member-${selected.members[0].id}"]`), "Document details");
    expect(await versionCount(modal)).toBe(4);
    await modal.getByRole("button", { name: "Compare newer source", exact: true }).click();
    await expect(
      modal.getByText("WORKING COPY " + theme, { exact: true }),
    ).toBeVisible();
    await modal.getByRole("button", { name: "Cancel comparison", exact: true }).click();
    await page.keyboard.press("Escape");
    await workspace(page, `TRAINING SOURCE ${theme}`);
    // Finish the drawer's close/focus restoration before editing its source.
    await expect(
      page.getByRole("dialog", { name: "Documents", exact: true }),
    ).toBeHidden();
    await page.getByLabel("Document section", { exact: true }).selectOption("addressing");
    const sourceSubject = page.getByRole("textbox", {
      name: "Subject",
      exact: true,
    });
    await editField(
      sourceSubject,
      `TRAINING SOURCE ${theme}`,
      `NEWER SOURCE ${theme}`,
    );
    await actions(page, /^Save checkpoint/);
    await expect(
      page.getByText("Checkpoint saved in this browser", { exact: true }),
    ).toBeVisible();
    modal = await packages(page);
    await choosePackageById(modal, packet.package.id);
    await inspectPackageMember(modal, selected.members[0].id);
    await openPackageDisclosure(modal.locator(`[id="package-member-${selected.members[0].id}"]`), "Document details");
    await modal.getByRole("button", { name: "Compare newer source", exact: true }).click();
    await expect(
      modal.getByRole("paragraph").filter({ hasText: new RegExp(`^NEWER SOURCE ${theme}$`) }),
    ).toBeVisible();
    await modal.getByRole("button", { name: "Adopt source as new revision", exact: true }).click();
    expect(await versionCount(modal)).toBe(5);
    await packageVersion(modal, selected.id);
    expect(
      await download(
        page,
        "Download retained PDF",
        "Download reviewed retained PDF",
      ),
    ).toEqual(retained);
    await page.keyboard.press("Escape");
    await workspace(page, `Actions for NEWER SOURCE ${theme}`);
    await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
    await workspace(page, "Trash");
    const trash = page.getByRole("dialog", { name: "Trash", exact: true });
    await trash.getByRole("button", { name: "Delete permanently", exact: true }).click();
    await page.getByRole("alertdialog", {
        name: "Permanently delete this document?",
        exact: true,
      }).getByRole("button", { name: "Delete permanently", exact: true }).click();
    await trash.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    modal = await packages(page);
    await choosePackageById(modal, packet.package.id);
    await inspectPackageMember(modal, selected.members[0].id);
    await openPackageDisclosure(modal.locator(`[id="package-member-${selected.members[0].id}"]`), "Document details");
    await expect(
      modal.getByText("Source: unavailable; preserved copy retained", {
        exact: false,
      }),
    ).toBeVisible();
    await packageVersion(modal, selected.id);
    expect(
      await download(
        page,
        "Download retained PDF",
        "Download reviewed retained PDF",
      ),
    ).toEqual(retained);
    await page.screenshot({
      path: info.outputPath(`package-${theme}.png`),
      scale: "css",
    });
    const fresh = await browser.newContext({
      viewport: page.viewportSize()!,
      userAgent: await page.evaluate(() => navigator.userAgent),
      isMobile: !!info.project.use.isMobile,
      hasTouch: !!info.project.use.hasTouch,
      serviceWorkers: "allow",
    });
    try {
      await appearance(fresh, theme);
      const restored = await fresh.newPage();
      await prepareOfflineApp(restored, baseURL!);
      await expect(
        restored.getByRole("button", { name: "Open workspace", exact: true }).or(restored.getByRole("button", { name: "Packages", exact: true })),
      ).toBeVisible();
      await fresh.setOffline(true);
      const freshModal = await packages(restored);
      await freshModal.getByLabel("Import editable package", { exact: true })
        .setInputFiles({
          name: "retained.dondocs-package.json",
          mimeType: "application/json",
          buffer: portable,
        });
      await expect(freshModal).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
      await packageSection(freshModal, 'Documents');
      await expect(
        freshModal.getByRole("heading", {
          name: `1. TRAINING SOURCE ${theme}`,
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await download(
          restored,
          "Download retained PDF",
          "Download reviewed retained PDF",
        ),
      ).toEqual(retained);
      await packageHeading(freshModal, '2. signed-original.pdf');
      await freshModal.getByRole("button", { name: "Download unchanged original", exact: true }).click();
      const originalDownload = restored.waitForEvent("download", { timeout: 90_000 });
      await approve(restored, "Download reviewed unchanged original");
      expect(await readFile((await (await originalDownload).path())!)).toEqual(
        original,
      );
      await inspectPackageMember(freshModal, selected.members[0].id);
      await freshModal.getByRole("button", { name: "Edit document", exact: true }).click();
      await expect(restored.getByRole("button", { name: "Back to package", exact: true })).toBeVisible();
      await restored.getByLabel("Document section", { exact: true }).selectOption("addressing");
      await expect(
        restored.getByRole("textbox", { name: "Subject", exact: true }),
      ).toHaveValue(`TRAINING SOURCE ${theme}`);
    } finally {
      await fresh.close();
    }
  });
}

test("configured package survives fresh offline import, native editing, reload and exact pinned output", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  await appearance(context, "dark");
  const pdf = await PDFDocument.create(),
    blank = pdf.addPage([612, 792]);
  blank.drawText("EXACT PACKAGE FORM BLANK", {
    x: 40,
    y: 750,
    font: await pdf.embedFont(StandardFonts.Helvetica),
    size: 12,
  });
  const bytes = Buffer.from(await pdf.save()),
    hash = sha(bytes);
  const definition = {
    schemaVersion: 2,
    formId: "package_fixture",
    label: "Package fixture",
    definitionRevision: "exact-v1",
    templateRevision: hash,
    directory: "package-fixture",
    pages: [{ file: "page1.pdf", width: 612, height: 792, sha256: hash }],
    fields: {
      name: { kind: "text", label: "Fictional name", requiredAt: "export" },
    },
    placements: [
      {
        fieldId: "name",
        page: 1,
        appearance: "text",
        overflow: "error",
        box: { left: 40, top: 710, width: 400, height: 24 },
      },
    ],
    sections: [{ id: "identity", title: "Identity", fields: ["name"] }],
    rowGroups: {},
  };
  await page.route("**/templates/**", (route) =>
    route.request().url().endsWith("/package-fixture/page1.pdf")
      ? route.fulfill({ contentType: "application/pdf", body: bytes })
      : route.fulfill({ json: { templates: [] } }),
  );
  await page.goto("/");
  await importDraft(page, {
    genericForm: {
      definition,
      answers: { name: "Fictional retained form" },
      rows: {},
      answerRevision: 0,
    },
  });
  let modal = await packages(page);
  await modal.getByRole("textbox", { name: "Package name", exact: true })
    .fill("Configured package");
  await modal.getByRole("button", { name: "Create package", exact: true }).click();
  await capturePackageDocument(modal);
  await preparePackageExport(modal, 'pdf');
  await expect(modal.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
  await approve(page, "Download PDF");
  await expect(modal.getByRole("status").filter({ hasText: "PDF downloaded. A copy is kept with this version." })).toContainText(
    "PDF downloaded. A copy is kept with this version.",
  );
  await expect(
    modal.getByRole("region", { name: "Retained package PDF", exact: true })
      .locator('[data-pdf-layer="active"] canvas')
      .first(),
  ).toBeVisible();
  const retained = await download(
    page,
    "Download retained PDF",
    "Download reviewed retained PDF",
  );
  expect((await text(retained))[0]).toContain("EXACT PACKAGE FORM BLANK");
  expect((await text(retained))[0]).toContain("Fictional retained form");
  const portable = await download(
    page,
    "Export editable package",
    "Download editable package",
  );
  await info.attach("configured-retained-pdf", {
    body: retained,
    contentType: "application/pdf",
  });
  const fresh = await browser.newContext({
    viewport: page.viewportSize()!,
    userAgent: await page.evaluate(() => navigator.userAgent),
    isMobile: !!info.project.use.isMobile,
    hasTouch: !!info.project.use.hasTouch,
    serviceWorkers: "allow",
  });
  try {
    await appearance(fresh, "dark");
    const [catalog, missingTemplate] = await Promise.all([
      fresh.request.get(`${baseURL}/templates/index.json`),
      fresh.request.get(`${baseURL}/templates/package-fixture/page1.pdf`),
    ]);
    expect(await catalog.text()).not.toContain('package_fixture');
    expect(sha(await missingTemplate.body())).not.toBe(hash);
    const restored = await fresh.newPage();
    await prepareOfflineApp(restored, baseURL!);
    await fresh.setOffline(true);
    modal = await packages(restored);
    await modal.getByLabel("Import editable package", { exact: true })
      .setInputFiles({
        name: "configured-package.json",
        mimeType: "application/json",
        buffer: portable,
      });
    await expect(modal).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
    await packageSection(modal, 'Documents', true);
    const editForm = modal.getByRole('button', { name: 'Edit form', exact: true });
    await expect(editForm).toBeVisible();
    expect(await download(restored, 'Download retained PDF', 'Download reviewed retained PDF')).toEqual(retained);
    await packageSection(modal, 'Documents');
    await editForm.click();
    const editor = restored.getByRole('dialog', { name: 'Configured package', exact: true });
    const field = editor.getByRole('textbox', { name: /^Fictional name/ });
    await editField(field, 'Fictional retained form', 'Fictional working form');
    await editor.getByRole('button', { name: 'Back to package', exact: true }).click();
    await expect(editor).toBeHidden();
    await restored.reload();
    modal = await openPackageWorkspace(restored);
    await choosePackageById(modal, JSON.parse(portable.toString('utf8')).package.id);
    await packageSection(modal, 'Documents');
    await editForm.click();
    await expect(field).toHaveValue('Fictional working form');
    await editor.getByRole('button', { name: 'Back to package', exact: true }).click();
    await expect(editor).toBeHidden();
    await preparePackageExport(modal, 'pdf');
    await expect(modal.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
    await approve(restored, "Download PDF");
    await expect(modal.getByRole("status").filter({ hasText: "PDF downloaded. A copy is kept with this version." })).toContainText(
      "PDF downloaded. A copy is kept with this version.",
    );
    await expect(
      modal.getByRole("region", { name: "Retained package PDF", exact: true })
        .locator('[data-pdf-layer="active"] canvas')
        .first(),
    ).toBeVisible();
    const edited = await download(
      restored,
      "Download retained PDF",
      "Download reviewed retained PDF",
    );
    expect((await text(edited))[0]).toContain("Fictional working form");
    await restored.screenshot({
      path: info.outputPath("configured-package.png"),
      scale: "css",
    });
  } finally {
    await fresh.close();
  }
});


test("publication PDF figures and long originals survive actual rendering and editable transfer", async ({ page, context }, info) => {
  await appearance(context, "light");
  await page.goto("/");
  const figure = await originalPdf();
  const source = {
    documentMode: "compliant", documentCategory: "correspondence", docType: "i_type",
    formData: { classLevel: "unclassified", unitLine1: "FICTIONAL TRAINING UNIT", sigLast: "Example", shortTitle: "MI 12345A-26/1", pcn: "184 123456 00", nomenclature: "SUPPORT EQUIPMENT", subject: "INSPECT THE BRACKET",
      date: "30 Oct 26", publicationSigningDate: "2026-10-15", controllingOffice: "Program Office", cuiDistStatement: "A", signatureType: "digital",
      fontFamily: "times", fontSize: "12pt", publicationType: "MI", miUrgency: "normal", miCompletionDate: "" },
    paragraphs: [
      { id: "purpose", level: 0, header: "Purpose", text: "Inspect the support bracket." },
      { id: "administration", level: 0, header: "Administrative Instructions", text: `For questions or concerns with the content or procedures in this Modification Instruction (MI) contact office@example.mil. ${DISCREPANCY_NOTICE} ${MI_REPORTING}` },
      { id: "pdf-figure", level: 0, text: "Preserved PDF diagram", figure: { data: figure.toString("base64"), name: "native-figure.pdf", type: "application/pdf" } },
    ], references: [], enclosures: [], copyTos: [], distributions: [], endItems: [], publicationTables: {},
  };
  await importDraft(page, source);
  const modal = await packages(page);
  await modal.getByRole("textbox", { name: "Package name", exact: true }).fill("Publication resource regression");
  await modal.getByRole("button", { name: "Create package", exact: true }).click();
  await packageSection(modal, 'Documents', true);
  await capturePackageDocument(modal);
  const originalName = `${"supporting-original-".repeat(8)}.pdf`;
  await packageSection(modal, 'Documents', true);
  await openAddDocuments(modal);
  await modal.getByLabel("New member role", { exact: true }).selectOption("supporting-document");
  await packageSection(modal, 'Documents', true);
  await modal.getByLabel("Add original PDF", { exact: true }).setInputFiles({ name: originalName, mimeType: "application/pdf", buffer: figure });
  await expect(modal.getByRole("heading", { name: /^2\. supporting-original-/ })).toBeVisible();
  await preparePackageExport(modal, 'pdf');
  await expect(modal.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
  await approve(page, "Download PDF");
  await expect(modal.getByRole("status").filter({ hasText: "PDF downloaded. A copy is kept with this version." })).toContainText("PDF downloaded. A copy is kept with this version.", { timeout: 60_000 });
  const rendered = await download(page, "Download retained PDF", "Download reviewed retained PDF");
  const pages = await text(rendered);
  expect(pages.join(" ")).toContain("Preserved PDF diagram");
  expect(pages.filter(value => value.includes("SYNTHETIC ORIGINAL"))).toHaveLength(2);
  const portable = JSON.parse((await download(page, "Export editable package", "Download editable package")).toString("utf8"));
  const revision = portable.package.revisions[0];
  expect(revision.members[1].original.name).toBe(originalName);
  expect(revision.members[1].label.length).toBeLessThanOrEqual(120);
  expect(revision.outputs[0].boundaries[1].firstPageLabel.length).toBeGreaterThan(80);
  const retainedOriginal = portable.portableResources.entries.find((entry: {path: string}) => entry.path === `assets/${revision.members[1].original.id}`);
  expect(Buffer.from(retainedOriginal.data, "base64")).toEqual(figure);
  const retainedDraft = portable.portableResources.entries.find((entry: {path: string}) => entry.path === `assets/${revision.members[0].draft.id}`);
  expect(Buffer.from(JSON.parse(Buffer.from(retainedDraft.data, "base64").toString("utf8")).paragraphs[2].figure.data, "base64")).toEqual(figure);
  await writeFile(info.outputPath("publication-package.pdf"), rendered);
  await info.attach("publication-package.pdf", { body: rendered, contentType: "application/pdf" });
});

test("maximum-length package names duplicate durably and empty originals cannot become members", async ({ page, context }) => {
  await appearance(context, "light");
  await page.goto("/");
  const empty = await PDFDocument.create();
  const emptyBytes = Buffer.from(await empty.save({ addDefaultPage: false }));
  let previousCopyId: string | undefined;
  for (const name of ["A".repeat(120), "😀".repeat(60)]) {
    let modal = await openPackageWorkspace(page);
    if (previousCopyId) await expect(modal.locator(`button[data-package-id="${previousCopyId}"]`)).toBeVisible();
    await newPackage(modal);
    await expandPackageTools(modal);
    const nameInput = modal.getByRole("textbox", { name: "Package name", exact: true });
    await nameInput.fill(name);
    await expect(nameInput).toHaveValue(name);
    await modal.getByRole("button", { name: "Create package", exact: true }).click();
    expect(await selectedPackageId(modal)).not.toBe('');
    await packageSection(modal, 'Overview', true);
    await modal.getByRole("button", { name: "Duplicate", exact: true }).click();
    await expandPackageTools(modal);
    const input = modal.getByRole("textbox", { name: "Package name", exact: true });
    await expect(input).toHaveValue(/ copy$/);
    const copiedName = await input.inputValue();
    const copiedId = await selectedPackageId(modal);
    expect(copiedName.length).toBeLessThanOrEqual(120);
    expect(Buffer.from(copiedName).toString("utf8")).toBe(copiedName);
    await page.reload();
    modal = await openPackageWorkspace(page);
    await expect(modal.locator('button[data-package-id]').filter({ hasText: copiedName })).toHaveCount(1);
    await choosePackageById(modal, copiedId);
    await expect(modal.getByRole('heading', { name: copiedName, exact: true, level: 1 })).toBeVisible();
    await packageSection(modal, 'Documents', true);
    await modal.getByLabel("Add original PDF", { exact: true }).setInputFiles({ name: "empty-original.pdf", mimeType: "application/pdf", buffer: emptyBytes });
    await expect(modal.getByRole("alert")).toContainText(/at least one page/i);
    await expect(modal.getByRole("heading", { name: /^1\./ })).toHaveCount(0);
    await page.reload();
    modal = await openPackageWorkspace(page);
    await expect(modal.locator('button[data-package-id]').filter({ hasText: copiedName })).toHaveCount(1);
    await choosePackageById(modal, copiedId);
    await packageSection(modal, 'Documents');
    await expect(modal.getByRole("heading", { name: /^1\./ })).toHaveCount(0);
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modal).toBeHidden();
    previousCopyId = copiedId;
  }
});


test("package-name validation preserves Unicode and blocks overlong commits", async ({ page, context }) => {
  await appearance(context, "light");await page.goto("/");
  let modal = await packages(page), name = modal.getByRole("textbox", { name: "Package name", exact: true });
  await name.fill("A".repeat(121));await expect(name).toHaveValue("A".repeat(121));await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(modal.getByText("Use a package name of 120 characters or fewer.")).toBeVisible();
  await expect(modal.getByRole("button", { name: "Create package", exact: true })).toBeDisabled();
  const unicode = "😀".repeat(60);await name.fill(unicode);await expect(name).toHaveValue(unicode);
  await modal.getByRole("button", { name: "Create package", exact: true }).click();
  expect(await selectedPackageId(modal)).not.toBe('');
  const id = await selectedPackageId(modal);
  await packageSection(modal, 'Overview');
  await modal.getByText("Rename package", { exact: true }).click();
  await name.fill("B".repeat(121));await expect(modal.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
  await page.reload();
  modal = await openPackageWorkspace(page);
  await choosePackageById(modal, id);
  name = modal.getByRole("textbox", { name: "Package name", exact: true });
  await packageSection(modal, 'Overview');
  await modal.getByText("Rename package", { exact: true }).click();
  await expect(name).toHaveValue(unicode);await expect(modal).toHaveAttribute('data-package-id', id);
  await showPackageLibrary(modal); await expect(modal.locator('button[data-package-id]')).toHaveCount(1);
});
