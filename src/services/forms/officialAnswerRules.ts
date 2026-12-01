interface OfficialAnswerRules {
  shortDates?: readonly { field: string; label: string }[];
  shortDateOrder?: readonly { earlier: string; later: string; whenChecked: string; message: string }[];
  exclusiveChecks?: readonly { fields: string[]; label: string }[];
}

export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function isValidShortDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{6}$/.test(value) &&
    isValidCalendarDate(`20${value.slice(0, 2)}-${value.slice(2, 4)}-${value.slice(4)}`);
}

/** Apply the edition's rules to either editor answers or the widgets in a returned original. */
export function officialAnswerIssues(rules: OfficialAnswerRules, answer: (field: string) => unknown,
  checked: (field: string) => boolean) {
  const issues: { field: string; code: string; message: string }[] = [];
  for (const { field, label } of rules.shortDates ?? []) {
    const value = answer(field);
    if (value == null || value === '') continue;
    if (!isValidShortDate(value)) {
      issues.push({ field, code: 'date', message: label + ' must be a valid date in YYMMDD format.' });
    }
  }
  for (const { earlier, later, whenChecked, message } of rules.shortDateOrder ?? []) {
    if (!checked(whenChecked)) continue;
    const start = answer(earlier), end = answer(later);
    if (isValidShortDate(start) && isValidShortDate(end) && end < start) {
      issues.push({ field: later, code: 'date-order', message });
    }
  }
  for (const { fields, label } of rules.exclusiveChecks ?? []) {
    const selected = fields.filter(checked);
    if (selected.length > 1) issues.push({ field: selected[1], code: 'conflicting-decision', message: label });
  }
  return issues;
}
