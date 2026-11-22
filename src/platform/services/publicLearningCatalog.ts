import { readApiResponse } from './apiResponse';
import type { CatalogItemSummary, CatalogItemDetail } from '../../../server/platform/content/contentPublicationTypes';

export type { CatalogItemSummary, CatalogItemDetail };

export interface CatalogPage {
  data: CatalogItemSummary[];
  total: number;
  limit: number;
  offset: number;
}

interface CatalogFilters {
  search?: string;
  locale?: string;
  offset?: number;
  limit?: number;
}

const readPublic = async <T,>(path: string, signal?: AbortSignal): Promise<T> =>
  readApiResponse<T>(await fetch(`/api/v1/learning/catalog${path}`, {
    credentials: 'omit', cache: 'no-store', signal,
  }));

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isOptionalText = (value: unknown): boolean => value === undefined || isText(value);
const requiredSummaryTextFields = ['id', 'contentItemId', 'locale', 'title', 'licenseType', 'publishedAt'] as const;
const optionalSummaryTextFields = ['summary', 'attribution'] as const;
const hasFields = (value: Record<string, unknown>, fields: readonly string[], check: (field: unknown) => boolean): boolean =>
  fields.every(field => check(value[field]));

const isIntegerAtLeast = (value: unknown, minimum: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
const isSummary = (value: unknown): value is CatalogItemSummary & Record<string, unknown> =>
  isObject(value)
  && hasFields(value, requiredSummaryTextFields, isText)
  && hasFields(value, optionalSummaryTextFields, isOptionalText)
  && isIntegerAtLeast(value.version, 1)
  && value.kind === 'TEXT';

const isLearningOption = (value: unknown): boolean =>
  isObject(value) && isText(value.id) && isText(value.text);
const isPublicActivity = (value: unknown): boolean =>
  isObject(value) && isText(value.prompt) && Array.isArray(value.options) && value.options.every(isLearningOption);
const isStringArray = (value: unknown): boolean =>
  Array.isArray(value) && value.every(isText);
const isCatalogItemDetail = (value: unknown): value is CatalogItemDetail =>
  isSummary(value)
  && isText(value['body'])
  && isStringArray(value['allowedMarkets'])
  && (value['metadata'] === undefined || isObject(value['metadata']))
  && (value['activity'] === undefined || isPublicActivity(value['activity']));

const hasValidPageCounts = (page: Record<string, unknown>): boolean =>
  isIntegerAtLeast(page.total, 0)
  && isIntegerAtLeast(page.limit, 1)
  && isIntegerAtLeast(page.offset, 0);
const isCatalogPage = (value: unknown): value is CatalogPage =>
  isObject(value)
  && Array.isArray(value.data)
  && value.data.every(isSummary)
  && hasValidPageCounts(value);

const pageQuery = (filters: CatalogFilters): URLSearchParams =>
  new URLSearchParams({ limit: String(filters.limit ?? 20), offset: String(filters.offset ?? 0) });

const catalogQuery = (filters: CatalogFilters): string => {
  const query = pageQuery(filters);
  const search = filters.search?.trim();
  if (search) query.set('search', search);
  if (filters.locale) query.set('locale', filters.locale);
  return `?${query}`;
};

const readCatalogPage = async (filters: CatalogFilters, signal?: AbortSignal): Promise<CatalogPage> => {
  const result = await readPublic<unknown>(catalogQuery(filters), signal);
  if (!isCatalogPage(result)) throw new Error('INVALID_CATALOG_RESPONSE');
  return result;
};

const readCatalogItem = async (id: string, signal?: AbortSignal): Promise<CatalogItemDetail> => {
  const result = await readPublic<{ data: unknown }>(`/${encodeURIComponent(id)}`, signal);
  if (!isCatalogItemDetail(result.data)) throw new Error('INVALID_CATALOG_RESPONSE');
  return result.data;
};

export const publicLearningCatalog = {
  list: readCatalogPage,
  get: readCatalogItem,
};
