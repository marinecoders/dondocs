# Output capabilities

Generated from `resolveCapabilities` and `documentOutputConfig`. Update with `npm run docs:capabilities`; CI checks for drift.

This matrix describes operations in the browser app. For the separate local service, see the [companion guide](COMPANION.md).

## Reading the matrix

| Status | Meaning |
|---|---|
| supported | The operation is available for this format. Rendering and document checks still apply. |
| partial | The operation is available with the omissions or additional resources described below. |
| unsupported | The operation is unavailable for this format. |
| not-ready | A required form definition has not loaded successfully. |
| invalid-data | The request, document type, mode or form definition is invalid or mismatched. |

The table uses recognized document types and a valid loaded definition for the configured-form example. It therefore shows supported, partial or unsupported, rather than transient load or validation states.

Compliant and Custom are application modes. Where output availability differs, the table shows the status in each mode. The final table lists letter and memorandum content controls. Neither mode certifies regulatory compliance.

## Available operations

| Document | PDF | Word | TeX fragments | Flat TeX | Preview | Batch PDF | Share link |
|---|---|---|---|---|---|---|---|
| Marine Corps Order | supported | partial | partial | supported | supported | supported | supported |
| Marine Corps Bulletin | supported | partial | partial | supported | supported | supported | supported |
| SECNAV Instruction | supported | unsupported in Compliant / partial in Custom | unsupported in Compliant / partial in Custom | unsupported in Compliant / supported in Custom | supported | supported | supported |
| SECNAV Notice | supported | unsupported in Compliant / partial in Custom | unsupported in Compliant / partial in Custom | unsupported in Compliant / supported in Custom | supported | supported | supported |
| Change Transmittal | supported | unsupported in Compliant / partial in Custom | unsupported in Compliant / partial in Custom | unsupported in Compliant / supported in Custom | supported | supported | supported |
| HQMC Position/Decision Paper | supported | partial | partial | supported | supported | supported | supported |
| HQMC Information Paper | supported | partial | partial | supported | supported | supported | supported |
| Coordination Page | supported | partial | partial | supported | supported | supported | supported |
| Naval Letter (on letterhead) | supported | partial | partial | supported | supported | supported | supported |
| Standard Letter (plain paper) | supported | partial | partial | supported | supported | supported | supported |
| Business Letter | supported | partial | partial | supported | supported | supported | supported |
| Multiple Address Letter | supported | partial | partial | supported | supported | supported | supported |
| Joint Letter | supported | partial | partial | supported | supported | supported | supported |
| Same-Page Endorsement | supported | partial | partial | supported | supported | supported | supported |
| New-Page Endorsement | supported | partial | partial | supported | supported | supported | supported |
| Memorandum for the Record (MFR) | supported | partial | partial | supported | supported | supported | supported |
| Plain Paper Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Letterhead Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Decision Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Executive Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Memorandum of Agreement (MOA) | supported | partial | partial | supported | supported | supported | supported |
| Memorandum of Understanding (MOU) | supported | partial | partial | supported | supported | supported | supported |
| Joint Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Memorandum For | supported | partial | partial | supported | supported | supported | supported |
| Executive Correspondence | supported | partial | partial | supported | supported | supported | supported |
| Standard Memorandum (HqDON) | supported | partial | partial | supported | supported | supported | supported |
| Action Memorandum | supported | partial | partial | supported | supported | supported | supported |
| Information Memorandum | supported | partial | partial | supported | supported | supported | supported |
| SL-3 Components List | supported | partial | partial | unsupported | supported | supported | supported |
| SL-4 Repair Parts List | supported | partial | partial | unsupported | supported | supported | supported |
| TM/IETM Cover and Signature Pages | supported | partial | partial | unsupported | supported | supported | supported |
| Technical Volume | supported | partial | partial | unsupported | supported | supported | supported |
| I-Type Instruction (MI/SI/TI/LI) | supported | partial | partial | unsupported | supported | supported | supported |
| NAVMC 10274 - Administrative Action | supported | unsupported | unsupported | unsupported | supported | supported | supported |
| NAVMC 118 (11) - Administrative Remarks (6105) | supported | unsupported | unsupported | unsupported | supported | supported | supported |
| Configured form (valid definition loaded) | supported | unsupported | unsupported | unsupported | supported | supported | supported |

## Partial operations and readiness

- Word embeds one PNG signature image in supported correspondence and PNG/JPEG figures in business letters. Dual-signer documents require explicit junior or senior image assignment; the other block stays unsigned. Information-memorandum images appear with the FROM sender. Those two image placements are Word-only. Reference titles with safe URLs remain linked in Word; the hyperlink checkbox controls PDF links separately. PDF enclosure pages stay separate by default; browser Word export can optionally include them as page images. Certificate signatures and interactive PDF fields remain in the originals. Word and PDF use separate layout engines; pagination can differ.
- SL-3, SL-4, I-Type instructions, TM/IETM front matter and Technical Volumes export editable Word files. Use PNG or JPEG for figures in Word. Stock-list front-matter entries and Technical Volume contents link to their headings. Those entries omit page numbers. Check publication layout in the receiving Word environment before release.
- SECNAV Instructions, SECNAV Notices and Change Transmittals use fixed-layout PDF in Compliant mode so DonDocs can verify the page limit. Custom mode also offers editable Word and LaTeX drafts. Use PDF to deliver change-transmittal replacement pages with their original numbering.
- Normal TeX downloads contain configuration fragments, including distribution and copy-to content. They need templates and assets to form a standalone project. Flat TeX is the Pandoc input dialect.
- Share links transfer a draft snapshot, including retained fields that may not appear in the current rendered format. Current native handoffs include required attachments and signature images; configured-form handoffs include exact blank template pages. Copies beyond the reliable link limit use encrypted files. Older links may require separately available assets. Review the [sharing workflow](USER_GUIDE.md#password-protected-sharing) before transfer.
- Configured forms must load a valid, matching definition with a SHA-256 checksum for every template page before preview, PDF export, or sharing. Missing or failed definition loads report not-ready; invalid definitions report invalid-data. Configured-form batches support text, identifier, date, decimal, boolean, single-choice and multiple-selection fields. Multiple selections use reviewed JSON arrays of option IDs or unique labels. Repeating groups use reviewed JSON arrays of typed row objects, limited by printed capacity and documented row/input budgets; signing fields stay blank. Each job retains its exact definition and verified template pages before rendering.
- A valid definition does not mean the template PDF bytes are already available offline. Preview and export also need the matching template pages. See [form templates](FORM_TEMPLATES.md) and [output limits](OUTPUT_LIMITS.md).
- Preview does not issue export or privacy approval. Correspondence previews can initially omit appended PDF pages while an enhancement pass runs; check the finished download before distribution.

Operation availability does not establish engine readiness, valid template geometry, completed content or processing authorization. PDF, Word and TeX exports also require a ready [deployment policy](CLASSIFICATION_CONFIG.md), available rendering resources and any required content review. See the [export workflow](USER_GUIDE.md#export-and-sign).

## Correspondence content controls

This table covers letters, endorsements, memoranda and agreements. Each cell lists **numbered paragraphs / formal references / formal enclosures** for rendered output. The values come from the same configuration used by the editor and renderers.

| Document | Compliant mode | Custom mode |
|---|---|---|
| Marine Corps Order | yes / yes / yes | yes / yes / yes |
| Marine Corps Bulletin | yes / yes / yes | yes / yes / yes |
| SECNAV Instruction | yes / yes / yes | yes / yes / yes |
| SECNAV Notice | yes / yes / yes | yes / yes / yes |
| Change Transmittal | yes / yes / yes | yes / yes / yes |
| HQMC Position/Decision Paper | yes / yes / no | yes / yes / no |
| HQMC Information Paper | yes / no / no | yes / no / no |
| Coordination Page | no / no / no | no / no / no |
| Naval Letter (on letterhead) | yes / yes / yes | yes / yes / yes |
| Standard Letter (plain paper) | yes / yes / yes | yes / yes / yes |
| Business Letter | no / no / yes | yes / yes / yes |
| Multiple Address Letter | yes / yes / yes | yes / yes / yes |
| Joint Letter | yes / yes / yes | yes / yes / yes |
| Same-Page Endorsement | yes / yes / yes | yes / yes / yes |
| New-Page Endorsement | yes / yes / yes | yes / yes / yes |
| Memorandum for the Record (MFR) | yes / yes / yes | yes / yes / yes |
| Plain Paper Memorandum | yes / yes / yes | yes / yes / yes |
| Letterhead Memorandum | yes / yes / yes | yes / yes / yes |
| Decision Memorandum | yes / yes / yes | yes / yes / yes |
| Executive Memorandum | no / yes / yes | yes / yes / yes |
| Memorandum of Agreement (MOA) | yes / yes / yes | yes / yes / yes |
| Memorandum of Understanding (MOU) | yes / yes / yes | yes / yes / yes |
| Joint Memorandum | yes / yes / yes | yes / yes / yes |
| Memorandum For | yes / yes / yes | yes / yes / yes |
| Executive Correspondence | no / no / yes | yes / yes / yes |
| Standard Memorandum (HqDON) | no / yes / yes | yes / yes / yes |
| Action Memorandum | no / no / yes | yes / yes / yes |
| Information Memorandum | no / no / yes | yes / yes / yes |

Technical publications use their own content models: I-Type instructions, structured SL-3/SL-4 stock lists, TM/IETM cover and authentication pages, and full Technical Volumes. The general correspondence flags do not describe those models. SL-3/SL-4 templates suppress ordinary formal reference and enclosure lists. SL-4 and TM/IETM output also exclude retained correspondence body and list fields, including in Custom mode. See [technical publications](TECHNICAL_PUBLICATIONS.md).
