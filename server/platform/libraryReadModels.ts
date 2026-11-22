import type { LibraryResource, LibraryResourceType, LibraryResourceStatus, LibraryResourceVisibility, LibraryStats } from './types.ts';

export interface LibraryReadFilter {
  subjectId?: string;
  gradeLevelId?: string;
  courseId?: string;
  unitId?: string;
  lessonId?: string;
  resourceType?: LibraryResourceType;
  status?: LibraryResourceStatus;
  visibility?: LibraryResourceVisibility;
  search?: string;
}

const exactFilterKeys = [
  'subjectId', 'gradeLevelId', 'courseId', 'unitId', 'lessonId', 'resourceType', 'status', 'visibility',
] as const;

const matchesOptionalText = (text: string | undefined, query: string): boolean =>
  Boolean(text && text.toLowerCase().includes(query));

const matchesTags = (tags: string[] | undefined, query: string): boolean =>
  Array.isArray(tags) && tags.some(tag => tag.toLowerCase().includes(query));

const matchesLibrarySearch = (resource: LibraryResource, query: string): boolean =>
  resource.title.toLowerCase().includes(query) ||
  matchesOptionalText(resource.description, query) ||
  matchesTags(resource.tags, query) ||
  matchesOptionalText(resource.authorName, query);

// The caller retains tenant/role gates and supplies a fresh, scoped array.
export const selectLibraryResources = (resources: LibraryResource[], filter?: LibraryReadFilter): LibraryResource[] => {
  for (const key of exactFilterKeys) {
    const selected = filter?.[key];
    if (selected) resources = resources.filter(resource => resource[key] === selected);
  }
  if (filter?.search && filter.search.trim()) {
    const query = filter.search.trim().toLowerCase();
    resources = resources.filter(resource => matchesLibrarySearch(resource, query));
  }
  return resources.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
};

type SubjectSummary = LibraryStats['bySubject'][number];
type GradeSummary = LibraryStats['byGrade'][number];

const addSubjectSummary = (
  resource: LibraryResource,
  summaries: Map<string, SubjectSummary>,
  subjectName: (id: string) => string | undefined,
): void => {
  if (!resource.subjectId) return;
  const name = resource.subjectName || subjectName(resource.subjectId) || 'عام';
  const current = summaries.get(resource.subjectId) || { subjectId: resource.subjectId, subjectName: name, count: 0 };
  current.count++;
  summaries.set(resource.subjectId, current);
};

const addGradeSummary = (
  resource: LibraryResource,
  summaries: Map<string, GradeSummary>,
  gradeLevelName: (id: string) => string | undefined,
): void => {
  if (!resource.gradeLevelId) return;
  const name = resource.gradeLevelName || gradeLevelName(resource.gradeLevelId) || 'عام';
  const current = summaries.get(resource.gradeLevelId) || { gradeLevelId: resource.gradeLevelId, gradeLevelName: name, count: 0 };
  current.count++;
  summaries.set(resource.gradeLevelId, current);
};

const incrementResourceType = (counts: Record<LibraryResourceType, number>, type: LibraryResourceType): void => {
  if (type in counts) counts[type]++;
};

// Read-only name resolvers keep the Maps and their ownership in PlatformDatabase.
export const summarizeLibraryResources = (
  resources: LibraryResource[],
  subjectName: (id: string) => string | undefined,
  gradeLevelName: (id: string) => string | undefined,
): LibraryStats => {
  let totalViews = 0;
  let totalDownloads = 0;
  let totalCompletions = 0;
  const byType: Record<LibraryResourceType, number> = {
    DOCUMENT: 0, PRESENTATION: 0, SPREADSHEET: 0, IMAGE: 0,
    VIDEO: 0, AUDIO: 0, EXTERNAL_LINK: 0, INTERACTIVE: 0,
  };
  const subjects = new Map<string, SubjectSummary>();
  const grades = new Map<string, GradeSummary>();
  for (const resource of resources) {
    totalViews += resource.viewCount || 0;
    totalDownloads += resource.downloadCount || 0;
    totalCompletions += resource.completionCount || 0;
    incrementResourceType(byType, resource.resourceType);
    addSubjectSummary(resource, subjects, subjectName);
    addGradeSummary(resource, grades, gradeLevelName);
  }
  return {
    totalResources: resources.length, totalViews, totalDownloads, totalCompletions, byType,
    bySubject: Array.from(subjects.values()),
    byGrade: Array.from(grades.values()),
  };
};
