/** Input normalization shared by the extracted academic routes. */
export const hasAcademicName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const hasInvalidOptionalName = (value: unknown): boolean =>
  value !== undefined && !hasAcademicName(value);

export const academicText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

export const optionalAcademicText = (value: unknown): string | undefined =>
  value ? String(value).trim() : undefined;

export const suppliedAcademicText = (value: unknown): string | undefined =>
  value === undefined ? undefined : String(value).trim();

export const optionalAcademicNumber = (value: unknown): number | undefined =>
  value === undefined ? undefined : Number(value);

export const isValidAcademicBoolean = (value: unknown): boolean =>
  value === undefined || typeof value === 'boolean';

export const suppliedAcademicBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const isAcademicNumericInput = (value: unknown): value is string | number => {
  if (typeof value === 'number') return true;
  return typeof value === 'string' && value.trim().length > 0;
};

export const isAcademicInteger = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!isAcademicNumericInput(value)) return false;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 2147483647;
};

export const suppliedAcademicValue = <T>(value: T | undefined, existing: T): T =>
  value === undefined ? existing : value;

/** Omitted fields must not erase existing values in the memory adapter. */
export const academicUpdates = <T extends object>(updates: Partial<T>): Partial<T> =>
  Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined)) as Partial<T>;
