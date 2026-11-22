import type { UserRole } from '../types.ts';

// Global platform roles are not institutional directory membership filters.
const DIRECTORY_ROLES: ReadonlySet<string> = new Set(['ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT']);

const optionalText = (input: unknown, maxLength: number) => {
  if (input === undefined) return { ok: true as const, value: undefined };
  if (typeof input !== 'string') return { ok: false as const };
  const value = input.trim();
  if (value.length > maxLength) return { ok: false as const };
  return { ok: true as const, value: value || undefined };
};

const institutionRole = (input: unknown) => {
  const parsed = optionalText(input, 64);
  if (!parsed.ok) return parsed;
  if (parsed.value !== undefined && !DIRECTORY_ROLES.has(parsed.value)) return { ok: false as const };
  return { ok: true as const, value: parsed.value as UserRole | undefined };
};

const positivePageInteger = (input: unknown, fallback: number): number | undefined => {
  if (input === undefined) return fallback;
  if (typeof input !== 'string') return undefined;
  if (!/^[1-9]\d*$/.test(input)) return undefined;
  const value = Number(input);
  return Number.isSafeInteger(value) ? value : undefined;
};

const pageWithinDirectoryBounds = (page: number, pageSize: number) =>
  pageSize <= 100 && Number.isSafeInteger((page - 1) * pageSize);

const hasDirectoryPagination = (query: Record<string, unknown>) =>
  query.page !== undefined || query.pageSize !== undefined;

const directoryPagination = (query: Record<string, unknown>) => {
  const page = positivePageInteger(query.page, 1);
  const pageSize = positivePageInteger(query.pageSize, 25);
  if (page === undefined || pageSize === undefined) return { ok: false as const };
  if (!pageWithinDirectoryBounds(page, pageSize)) return { ok: false as const };
  return {
    ok: true as const,
    paginationRequested: hasDirectoryPagination(query),
    page,
    pageSize,
  };
};

/** Reject untrusted filter shapes and oversized pagination before database access. */
export const parseInstitutionUserDirectoryQuery = (query: Record<string, unknown>) => {
  const role = institutionRole(query.role);
  if (!role.ok) return { ok: false as const, error: 'INVALID_ROLE' as const };

  const classroomId = optionalText(query.classroomId, 128);
  if (!classroomId.ok) return { ok: false as const, error: 'INVALID_CLASSROOM' as const };

  const search = optionalText(query.search, 160);
  if (!search.ok) return { ok: false as const, error: 'INVALID_SEARCH' as const };

  const pagination = directoryPagination(query);
  if (!pagination.ok) return { ok: false as const, error: 'INVALID_PAGINATION' as const };

  return {
    ok: true as const,
    role: role.value,
    classroomId: classroomId.value,
    search: search.value?.toLowerCase(),
    paginationRequested: pagination.paginationRequested,
    page: pagination.page,
    pageSize: pagination.pageSize,
  };
};
