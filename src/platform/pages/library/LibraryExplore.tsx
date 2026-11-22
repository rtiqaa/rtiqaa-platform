import { LibraryFilters } from './LibraryFilters';
import React from 'react';

import { Badge } from '../../components/Badge';

import {
  BookOpen,
  Layers,
  Sparkles,
  Eye,
  Download,
  Trash2,
  Edit,
  AlertCircle,
  Loader2,
  GraduationCap,
  Globe,
  Lock,
} from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

// Content and duplicate occurrence keep tag identity stable when other tags move.
const previewTags = (tags: string[]) => {
  const occurrences = new Map<string, number>();
  return tags.slice(0, 3).map(tag => {
    const occurrence = (occurrences.get(tag) ?? 0) + 1;
    occurrences.set(tag, occurrence);
    return { tag, key: `${tag}:${occurrence}` };
  });
};

export const renderLibraryExplore = (model: DigitalLibraryPageModel) => {
  const {
    resources,
    courses,
    subjects,
    gradeLevels,
    units,
    searchQuery,
    setSearchQuery,
    selectedType,
    setSelectedType,
    selectedSubject,
    setSelectedSubject,
    selectedGrade,
    setSelectedGrade,
    selectedTerm,
    setSelectedTerm,
    selectedCourse,
    setSelectedCourse,
    selectedUnit,
    setSelectedUnit,
    selectedLesson,
    setSelectedLesson,
    terms,
    isLoading,
    lessons,
    courseUnitsLoading,
    courseUnitsErrors,
    lessonsLoading,
    lessonsErrors,
    loadUnitsForCourse,
    loadLessonsForCourse,
    resourcesError,
    activeTab,
    canManageResource,
    loadResources,
    handleDownloadResource,
    handleOpenPreview,
    handleEditResource,
    handleDeleteResource,
    getTypeIcon,
    getTypeBadgeColor,
  } = model;
  const courseError = (errors: Record<string, string>) =>
    selectedCourse === 'ALL' ? null : errors[selectedCourse] || null;

  const renderFilters = () => (
    <LibraryFilters
      searchQuery={searchQuery}
      selectedType={selectedType}
      selectedSubject={selectedSubject}
      selectedGrade={selectedGrade}
      selectedTerm={selectedTerm}
      selectedCourse={selectedCourse}
      selectedUnit={selectedUnit}
      selectedLesson={selectedLesson}
      setSearchQuery={setSearchQuery}
      setSelectedType={setSelectedType}
      setSelectedSubject={setSelectedSubject}
      setSelectedGrade={setSelectedGrade}
      setSelectedTerm={setSelectedTerm}
      setSelectedCourse={setSelectedCourse}
      setSelectedUnit={setSelectedUnit}
      setSelectedLesson={setSelectedLesson}
      subjects={subjects}
      gradeLevels={gradeLevels}
      terms={terms}
      courses={courses}
      units={units}
      lessons={lessons}
      unitsLoading={selectedCourse !== 'ALL' && Boolean(courseUnitsLoading[selectedCourse])}
      unitsError={courseError(courseUnitsErrors)}
      lessonsLoading={selectedCourse !== 'ALL' && Boolean(lessonsLoading[selectedCourse])}
      lessonsError={courseError(lessonsErrors)}
      retryUnits={() => {
        if (selectedCourse !== 'ALL') loadUnitsForCourse(selectedCourse);
      }}
      retryLessons={() => {
        if (selectedCourse !== 'ALL') loadLessonsForCourse(selectedCourse);
      }}
    />
  );

  return (
    activeTab === 'EXPLORE' && (
      <div className="space-y-6">
        {renderFilters()}
        {/* Resources Cards Grid */}
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            جاري تحميل الأصول والمكتبة الرقمية...
          </div>
        ) : resourcesError ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-3xl border border-rose-500/30 bg-rose-950/20 p-10 text-center"
          >
            <AlertCircle className="h-8 w-8 text-rose-400" />
            <p className="text-sm text-rose-200">{resourcesError}</p>
            <button
              onClick={loadResources}
              className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : resources.length === 0 ? (
          <div className="bg-slate-900/40 border border-dashed border-slate-800 rounded-3xl p-12 text-center space-y-3">
            <BookOpen className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-300">لا توجد موارد تعليمية مطابقة لخيارات البحث</p>
            <p className="text-xs text-slate-500">جرب تغيير معايير التصفية أو قم بإضافة موارد تعليمية جديدة.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {resources.map((res) => {
              const renderHeader = () => {
                const renderPanel = () => {
                  const renderPanel3 = () => (
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={getTypeBadgeColor(res.resourceType) as React.ComponentProps<typeof Badge>['variant']}
                        size="sm"
                      >
                        <span className="flex items-center gap-1">
                          {getTypeIcon(res.resourceType)}
                          <span>{res.resourceType}</span>
                        </span>
                      </Badge>
                      <span className="text-[10px] uppercase font-bold text-slate-500 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                        {res.format}
                      </span>
                    </div>
                  );

                  return (
                    <div className="flex items-center justify-between">
                      {renderPanel3()}

                      <div className="flex items-center gap-1">
                        {res.visibility === 'PUBLIC_SCHOOL' && (
                          <span title="متاح لكافة المدرسة">
                            <Globe className="w-3.5 h-3.5 text-emerald-400" />
                          </span>
                        )}
                        {res.visibility === 'COURSE_STUDENTS' && (
                          <span title="متاح لطلاب المقرر">
                            <GraduationCap className="w-3.5 h-3.5 text-blue-400" />
                          </span>
                        )}
                        {res.visibility === 'TEACHERS_ONLY' && (
                          <span title="للمعلمين فقط">
                            <Lock className="w-3.5 h-3.5 text-amber-400" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                };

                const renderHeader2 = () => (
                  <div>
                    <h3
                      onClick={() => handleOpenPreview(res)}
                      className="text-sm font-bold text-white group-hover:text-cyan-400 cursor-pointer transition line-clamp-1"
                    >
                      {res.title}
                    </h3>
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                      {res.description || 'لا يوجد وصف تفصيلي لهذا الأصل التعليمي.'}
                    </p>
                  </div>
                );

                const renderPanel2 = () => (
                  <div className="flex items-center gap-1.5 text-[11px] text-cyan-300/80 bg-cyan-950/30 p-2 rounded-xl border border-cyan-900/30">
                    <Layers className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
                    <span className="truncate">
                      {[res.courseTitle, res.unitTitle, res.lessonTitle].filter(Boolean).join(' / ')}
                    </span>
                  </div>
                );

                const renderConditionalContent = () =>
                  res.tags &&
                  res.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {previewTags(res.tags).map(({ tag, key }) => (
                        <span
                          key={key}
                          className="text-[10px] text-slate-400 bg-slate-950/80 px-2 py-0.5 rounded-md border border-slate-800"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  );

                return (
                  <div className="space-y-3">
                    {/* Card Header: Type Badge & Visibility */}
                    {renderPanel()}

                    {/* Title & Description */}
                    {renderHeader2()}

                    {/* Unit / Course Hierarchy Breadcrumb */}
                    {(res.courseTitle || res.unitTitle) && renderPanel2()}

                    {/* AI Summary Snippet (if available) */}
                    {res.aiSummary && (
                      <div className="p-2 rounded-xl bg-purple-950/30 border border-purple-900/30 text-[11px] text-purple-300 flex items-start gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0 mt-0.5" />
                        <span className="line-clamp-2 leading-relaxed">{res.aiSummary}</span>
                      </div>
                    )}

                    {/* Tags */}
                    {renderConditionalContent()}
                  </div>
                );
              };

              const renderFooter = () => {
                const renderPanel4 = () => (
                  <div className="flex items-center gap-1.5">
                    {res.storageObjectId && (
                      <button
                        onClick={() => handleDownloadResource(res)}
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-xs font-semibold transition flex items-center gap-1"
                        title="تنزيل / فتح الملف"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تنزيل</span>
                      </button>
                    )}
                    <button
                      onClick={() => handleOpenPreview(res)}
                      className="px-3 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 text-xs font-semibold transition flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>معاينة</span>
                    </button>

                    {canManageResource(res) && (
                      <>
                        <button
                          onClick={() => handleEditResource(res)}
                          className="p-1.5 rounded-xl text-slate-400 hover:text-cyan-400 hover:bg-cyan-500/10 transition"
                          title="تعديل المورد"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteResource(res.id)}
                          className="p-1.5 rounded-xl text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                          title="حذف المورد"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                );

                return (
                  <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1" title="مشاهدات">
                        <Eye className="w-3.5 h-3.5 text-slate-400" />
                        <span>{res.viewCount}</span>
                      </span>
                      <span className="flex items-center gap-1" title="تحميلات">
                        <Download className="w-3.5 h-3.5 text-slate-400" />
                        <span>{res.downloadCount}</span>
                      </span>
                    </div>

                    {renderPanel4()}
                  </div>
                );
              };

              return (
                <div
                  key={res.id}
                  className="bg-slate-900/70 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 flex flex-col justify-between group transition hover:shadow-xl hover:shadow-cyan-950/20"
                >
                  {renderHeader()}

                  {/* Footer Metrics & Actions */}
                  {renderFooter()}
                </div>
              );
            })}
          </div>
        )}
      </div>
    )
  );
};
