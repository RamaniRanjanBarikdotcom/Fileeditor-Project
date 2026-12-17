import {
  requestedBudgetSchema, resourceBudgetSchema, type ExtractionWarning, type RequestedBudget, type ResourceBudget,
} from './contracts';

/** Keys where a larger value is stricter (the request may raise but never lower them). */
const STRICTER_WHEN_LARGER: ReadonlySet<keyof ResourceBudget> = new Set(['perHostDelayMs']);

/**
 * Narrows the administrator budget with the requester's values. A requested
 * value can only make a limit stricter; anything looser is ignored and
 * reported as a warning. Both inputs are validated.
 */
export function resolveBudget(admin: ResourceBudget, requested?: RequestedBudget):
{ budget: ResourceBudget; warnings: ExtractionWarning[] } {
  const limits = resourceBudgetSchema.parse(admin);
  const wanted = requestedBudgetSchema.parse(requested ?? {});
  const budget = { ...limits };
  const warnings: ExtractionWarning[] = [];
  for (const key of Object.keys(wanted) as Array<keyof ResourceBudget>) {
    const value = wanted[key];
    if (value === undefined) continue;
    const larger = STRICTER_WHEN_LARGER.has(key);
    const stricter = larger ? value >= limits[key] : value <= limits[key];
    if (stricter) budget[key] = value;
    else warnings.push({ code: 'BUDGET_CLAMPED', message: `Requested ${key} is outside the administrator limit; the limit applies.` });
  }
  return { budget, warnings };
}
