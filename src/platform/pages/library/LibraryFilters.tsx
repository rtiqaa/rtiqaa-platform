import React from 'react';
import { Search, FileText, Video, Presentation, FileSpreadsheet, Sparkles, Image, Music, Link } from 'lucide-react';
import type { Subject, GradeLevel, Course, CurriculumUnit, Lesson, Term } from '../../types';

interface LibraryFiltersProps {
  searchQuery: string;
  selectedType: string;
  selectedSubject: string;
  selectedGrade: string;
  selectedTerm: string;
  selectedCourse: string;
  selectedUnit: string;
  selectedLesson: string;
  setSearchQuery: (value: string) => void;
  setSelectedType: (value: string) => void;
  setSelectedSubject: (value: string) => void;
  setSelectedGrade: (value: string) => void;
  setSelectedTerm: (value: string) => void;
  setSelectedCourse: (value: string) => void;
  setSelectedUnit: (value: string) => void;
  setSelectedLesson: (value: string) => void;
  subjects: Subject[];
  gradeLevels: GradeLevel[];
  terms: Term[];
  courses: Course[];
  units: CurriculumUnit[];
  lessons: Lesson[];
  unitsLoading: boolean;
  unitsError: string | null;
  lessonsLoading: boolean;
  lessonsError: string | null;
  retryUnits: () => void;
  retryLessons: () => void;
}

export const LibraryFilters = ({
  searchQuery,
  selectedType,
  selectedSubject,
  selectedGrade,
  selectedTerm,
  selectedCourse,
  selectedUnit,
  selectedLesson,
  setSearchQuery,
  setSelectedType,
  setSelectedSubject,
  setSelectedGrade,
  setSelectedTerm,
  setSelectedCourse,
  setSelectedUnit,
  setSelectedLesson,
  subjects,
  gradeLevels,
  terms,
  courses,
  units,
  lessons,
  unitsLoading,
  unitsError,
  lessonsLoading,
  lessonsError,
  retryUnits,
  retryLessons,
}: LibraryFiltersProps) => {
  const renderFilterErrors = () => (
    <>
      {unitsError && selectedCourse !== 'ALL' && (
        <div role="alert" className="flex items-center justify-between gap-3 text-xs text-rose-300">
          <p>{unitsError}</p>
          <button type="button" onClick={retryUnits} className="shrink-0 font-bold underline">
            إعادة المحاولة
          </button>
        </div>
      )}
      {lessonsError && selectedCourse !== 'ALL' && (
        <div role="alert" className="flex items-center justify-between gap-3 text-xs text-rose-300">
          <p>{lessonsError}</p>
          <button type="button" onClick={retryLessons} className="shrink-0 font-bold underline">
            إعادة المحاولة
          </button>
        </div>
      )}
    </>
  );
  return (
    <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800/80 space-y-3">
      <div className="flex flex-col md:flex-row gap-3">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 absolute right-3.5 top-3.5 text-slate-500" />
          <input
            type="text"
            placeholder="ابحث بعنوان المورد أو وصفه أو الكلمات المفتاحية..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl pr-10 pl-4 py-2.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition"
          />
        </div>

        {/* Resource Type Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
          {[
            { id: 'ALL', label: 'الكل' },
            { id: 'DOCUMENT', label: 'مستندات', icon: FileText },
            { id: 'VIDEO', label: 'مرئي', icon: Video },
            { id: 'PRESENTATION', label: 'عروض', icon: Presentation },
            { id: 'SPREADSHEET', label: 'جداول', icon: FileSpreadsheet },
            { id: 'INTERACTIVE', label: 'تفاعلي', icon: Sparkles },
            { id: 'IMAGE', label: 'صور', icon: Image },
            { id: 'AUDIO', label: 'صوت', icon: Music },
            { id: 'EXTERNAL_LINK', label: 'روابط خارجية', icon: Link },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setSelectedType(item.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition flex items-center gap-1.5 ${
                selectedType === item.id
                  ? 'bg-cyan-500 text-slate-950 font-bold'
                  : 'bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800'
              }`}
            >
              {item.icon && <item.icon className="w-3.5 h-3.5" />}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Academic Dropdown Filters */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 pt-2 border-t border-slate-800/60 text-xs">
        <select
          value={selectedSubject}
          onChange={(e) => setSelectedSubject(e.target.value)}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">جميع المواد والمباحث</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={selectedGrade}
          onChange={(e) => setSelectedGrade(e.target.value)}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">جميع المراحل والصفوف</option>
          {gradeLevels.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>

        <select
          value={selectedTerm}
          onChange={(e) => {
            setSelectedTerm(e.target.value);
            setSelectedCourse('ALL');
            setSelectedUnit('ALL');
            setSelectedLesson('ALL');
          }}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">جميع الفصول الدراسية</option>
          {terms.map((term) => (
            <option key={term.id} value={term.id}>
              {term.name}
            </option>
          ))}
        </select>

        <select
          value={selectedCourse}
          onChange={(e) => {
            setSelectedCourse(e.target.value);
            setSelectedUnit('ALL');
            setSelectedLesson('ALL');
          }}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">جميع المقررات الدراسية</option>
          {courses
            .filter((course) => selectedTerm === 'ALL' || course.termId === selectedTerm)
            .map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
            ))}
        </select>

        <select
          value={selectedUnit}
          disabled={selectedCourse === 'ALL' || unitsLoading}
          onChange={(e) => {
            setSelectedUnit(e.target.value);
            setSelectedLesson('ALL');
          }}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">{unitsLoading ? 'جاري تحميل الوحدات...' : 'جميع الوحدات والفصول'}</option>
          {units.filter((unit) => unit.courseId === selectedCourse).map((u) => (
            <option key={u.id} value={u.id}>
              {u.title}
            </option>
          ))}
        </select>
        <select
          value={selectedLesson}
          onChange={(e) => setSelectedLesson(e.target.value)}
          disabled={selectedCourse === 'ALL' || lessonsLoading}
          className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-300 focus:outline-none focus:border-cyan-500"
        >
          <option value="ALL">{lessonsLoading ? 'جاري تحميل الدروس...' : 'جميع الدروس'}</option>
          {lessons
            .filter((lesson) => lesson.courseId === selectedCourse && (selectedUnit === 'ALL' || lesson.unitId === selectedUnit))
            .map((lesson) => (
              <option key={lesson.id} value={lesson.id}>
                {lesson.title}
              </option>
            ))}
        </select>
      </div>
      {renderFilterErrors()}
    </div>
  );
};
