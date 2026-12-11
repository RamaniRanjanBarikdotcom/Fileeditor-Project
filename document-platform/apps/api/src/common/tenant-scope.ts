export function tenantWhere<Filter extends Record<string, unknown>>(
  organizationId: string,
  filter: Filter,
): Omit<Filter, 'organizationId'> & { organizationId: string } {
  if (typeof organizationId !== 'string' || !organizationId.trim()) {
    throw new TypeError('An organization ID is required for tenant queries.');
  }
  return { ...filter, organizationId };
}
