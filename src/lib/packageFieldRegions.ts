import type { PdfFieldRegion } from '@/components/pdf/pdfMath';
import type { FormDefinition, Placement } from '@/services/forms/model';
import { page11Boxes } from '@/services/forms/page11Geometry';
import type { PackageFormValues } from './packageFormEditing';

function region(page: number, box: Placement['box'], size: { width: number; height: number }): PdfFieldRegion {
  return { page, left: box.left / size.width, top: 1 - box.top / size.height,
    width: box.width / size.width, height: box.height / size.height };
}

export function packageFieldRegions(target: HTMLElement, definition: FormDefinition | undefined, values: PackageFormValues): PdfFieldRegion[] {
  if (values.kind === 'page11') {
    if (!target.matches('input,textarea')) return [];
    const key = target.closest<HTMLElement>('[data-page11-field]')?.dataset.page11Field ?? target.id.replace(/^pkg-/, '');
    let box: keyof typeof page11Boxes;
    switch (key) {
      case 'firstName': case 'middleName': case 'lastName': box = 'name'; break;
      case 'edipi': case 'box11': box = key; break;
      case 'remarksText': box = 'remarks'; break;
      case 'remarksTextRight': box = 'remarksRight'; break;
      case 'entryDate': box = values.page11.remarksTextRight && !values.page11.remarksText ? 'remarksRight' : 'remarks'; break;
      default:
        if (key !== 'signature' && !/^p11-sig-\d+-statement$/.test(key)) return [];
        box = values.page11.remarksTextRight ? 'remarksRight' : 'remarks';
    }
    return [region(1, page11Boxes[box], { width: 612, height: 792 })];
  }
  if (!definition) return [];
  const cell = target.closest<HTMLElement>('[data-binding-group]')?.dataset;
  const field = cell?.bindingField ?? target.closest<HTMLElement>('[data-preview-field]')?.dataset.previewField;
  if (!field) return [];
  const placements = cell?.bindingGroup
    ? definition.rowGroups[cell.bindingGroup]?.rows[Number(cell.previewRowIndex)] ?? []
    : definition.placements;
  const option = target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type === 'checkbox')
    ? target.value : undefined;
  return placements.filter(p => p.fieldId === field && (!p.optionId || !option || p.optionId === option))
    .map(p => region(p.page, p.box, definition.pages[p.page - 1]));
}
