// Preserve the legacy selectors' truthy optional-filter semantics. Tenant scope
// must always be enforced explicitly by the caller, before these extra filters.
export const matchesOptionalFields = <T extends object>(
  record: T, filters: Partial<Record<keyof T, unknown>> | undefined, keys: readonly (keyof T)[],
): boolean => keys.every(key => {
  const expected = filters?.[key];
  return !expected || record[key] === expected;
});

export const lookupOptional = <T>(id: string | undefined, lookup: (id: string) => T): T | undefined =>
  id ? lookup(id) : undefined;

// Unlike optional chaining plus ??, an existing record's undefined field must
// replace the old value: this is how the existing update methods behave.
export const relatedValue = <T extends object, K extends keyof T>(
  record: T | undefined, key: K, previous: T[K] | undefined,
): T[K] | undefined => record ? record[key] : previous;

export const sqlNullable = <T>(value: T): T | null => value || null;

export const storedTimestamp = (value: Date | string | undefined | null): string =>
  value instanceof Date ? value.toISOString() : value || new Date().toISOString();

export const numericDefault = (value: unknown, fallback = 0): number => Number(value) || fallback;

export const matchesSearch = (search: string | undefined, values: readonly (string | undefined)[]): boolean => {
  if (!search) return true;
  const query = search.toLowerCase().trim();
  return values.some(value => value?.toLowerCase().includes(query));
};

export const updateExistingMapValue = <T extends object>(map: Map<string, T>, id: string, updates: Partial<T>): void => {
  const record = map.get(id);
  if (record) Object.assign(record, updates);
};

export const clearOtherCurrentRecords = <T extends { organizationId: string; isCurrent: boolean }>(
  records: Map<string, T>, organizationId: string, selectedId: string,
): void => {
  for (const [id, record] of records) {
    if (record.organizationId === organizationId && id !== selectedId) record.isCurrent = false;
  }
};

export const deleteCourseItems = <T extends { organizationId: string; courseId?: string }>(
  records: Map<string, T>, organizationId: string, courseId: string,
): void => {
  for (const [id, record] of records) {
    if (record.organizationId === organizationId && record.courseId === courseId) records.delete(id);
  }
};
