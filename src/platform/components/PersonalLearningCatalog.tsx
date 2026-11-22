import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { publicLearningCatalog, type CatalogPage, type CatalogItemDetail } from '../services/publicLearningCatalog';
import { PersonalLearningActivity } from './PersonalLearningActivity';

const labels = {
  ar: {
    title: 'تعلّم بطريقتك', intro: 'استكشف المواد العامة المنشورة واقرأها دون الحاجة إلى الانضمام لمؤسسة.',
    search: 'البحث في المواد', searchButton: 'بحث', language: 'لغة المحتوى', all: 'كل اللغات',
    loading: 'جاري تحميل المواد...', empty: 'لا توجد مواد منشورة تطابق اختيارك حاليًا.',
    error: 'تعذر تحميل المواد. حاول مرة أخرى.', retry: 'إعادة المحاولة', read: 'قراءة المادة',
    back: 'العودة للمواد', refresh: 'تحديث المادة', refreshList: 'تحديث القائمة',
    opening: 'جاري فتح المادة...', unavailable: 'تعذر فتح المادة. قد تكون غير متاحة الآن؛ يمكنك إعادة المحاولة أو العودة للمواد.',
    license: 'الترخيص', attribution: 'نسبة العمل', previous: 'السابق', next: 'التالي', count: 'مواد متاحة',
  },
  en: {
    title: 'Learn your way', intro: 'Explore published public materials and read without joining an institution.',
    search: 'Search materials', searchButton: 'Search', language: 'Content language', all: 'All languages',
    loading: 'Loading materials...', empty: 'No published materials match your selection yet.',
    error: 'Materials could not be loaded. Please try again.', retry: 'Try again', read: 'Read material',
    back: 'Back to materials', refresh: 'Refresh material', refreshList: 'Refresh list',
    opening: 'Opening material...', unavailable: 'This material could not be opened. It may be unavailable; try again or return to the list.',
    license: 'License', attribution: 'Attribution', previous: 'Previous', next: 'Next', count: 'materials available',
  },
};

interface ReadState<T> { key: string; data: T | null; error: boolean }
const blank = <T,>(): ReadState<T> => ({ key: '', data: null, error: false });
const textDirection = (locale: string): 'rtl' | 'ltr' => /^(ar|fa|he|ur)(-|$)/i.test(locale) ? 'rtl' : 'ltr';
const control = 'rounded-xl border border-slate-600 px-4 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-40';

type CatalogCopy = typeof labels.ar;
interface ListActions {
  search: React.FormEventHandler<HTMLFormElement>;
  draft: React.ChangeEventHandler<HTMLInputElement>;
  locale: React.ChangeEventHandler<HTMLSelectElement>;
  open: (id: string) => void;
  previous: () => void;
  next: () => void;
  refresh: () => void;
}
const currentRead = <T,>(state: ReadState<T>, key: string): ReadState<T> => state.key === key ? state : blank<T>();

const renderFailure = (message: string, retryLabel: string, retry: () => void) => <div className="space-y-3">
  <p role="alert" className="text-rose-300">{message}</p>
  <button type="button" className={control} onClick={retry}>{retryLabel}</button>
</div>;

const renderArticle = (copy: CatalogCopy, detail: CatalogItemDetail) => <article lang={detail.locale} dir={textDirection(detail.locale)} className="space-y-4 break-words">
  <h3 className="text-xl font-bold">{detail.title}</h3>
  {detail.summary && <p className="text-slate-300">{detail.summary}</p>}
  <p className="whitespace-pre-wrap leading-8">{detail.body}</p>
  <PersonalLearningActivity key={detail.id} versionId={detail.id} />
  <dl className="border-t border-slate-700 pt-4 text-sm text-slate-400 space-y-2">
    {detail.licenseType && <div><dt className="inline font-semibold">{copy.license}: </dt><dd className="inline">{detail.licenseType}</dd></div>}
    {detail.attribution && <div><dt className="inline font-semibold">{copy.attribution}: </dt><dd className="inline">{detail.attribution}</dd></div>}
  </dl>
</article>;

const renderDetail = (copy: CatalogCopy, state: ReadState<CatalogItemDetail>, refresh: () => void) => {
  if (state.error) return renderFailure(copy.unavailable, copy.retry, refresh);
  if (!state.data) return <p role="status">{copy.opening}</p>;
  return renderArticle(copy, state.data);
};

const renderReader = (copy: CatalogCopy, state: ReadState<CatalogItemDetail>, back: () => void, refresh: () => void) => <div className="space-y-4">
  <div className="flex flex-wrap gap-3">
    <button type="button" className={control} onClick={back}>{copy.back}</button>
    <button type="button" className={control} onClick={refresh}>{copy.refresh}</button>
  </div>
  {renderDetail(copy, state, refresh)}
</div>;

const renderFilters = (copy: CatalogCopy, draft: string, locale: string, actions: ListActions) => <form className="flex flex-wrap items-end gap-3" onSubmit={actions.search}>
  <label className="flex-1 min-w-0 space-y-1 text-sm">
    <span>{copy.search}</span>
    <input className="block w-full rounded-xl border border-slate-600 bg-slate-950 p-3" type="search" value={draft} maxLength={200} onChange={actions.draft} />
  </label>
  <button className={control} type="submit">{copy.searchButton}</button>
  <label className="space-y-1 text-sm"><span className="block">{copy.language}</span>
    <select className="rounded-xl border border-slate-600 bg-slate-950 p-3" value={locale} onChange={actions.locale}>
      <option value="">{copy.all}</option><option value="ar">العربية</option><option value="en">English</option>
    </select>
  </label>
</form>;

const renderCard = (copy: CatalogCopy, item: CatalogPage['data'][number], open: ListActions['open']) => <li key={item.id} className="rounded-xl border border-slate-700 bg-slate-950/60 p-4 space-y-3">
  <div lang={item.locale} dir={textDirection(item.locale)} className="space-y-2 break-words">
    <h3 className="font-bold">{item.title}</h3>{item.summary && <p className="text-sm text-slate-300">{item.summary}</p>}
  </div>
  <button type="button" className={control} aria-label={`${copy.read}: ${item.title}`} onClick={() => open(item.id)}>{copy.read}</button>
</li>;

const renderResults = (copy: CatalogCopy, page: CatalogPage, offset: number, actions: ListActions) => <>
  <p className="text-sm text-slate-400" role="status">{page.total} {copy.count}</p>
  {page.data.length === 0 && <p>{copy.empty}</p>}
  <ul className="grid gap-3 sm:grid-cols-2">{page.data.map(item => renderCard(copy, item, actions.open))}</ul>
  <nav aria-label={copy.title} className="flex flex-wrap gap-3">
    <button type="button" className={control} disabled={offset === 0} onClick={actions.previous}>{copy.previous}</button>
    <button type="button" className={control} disabled={offset + page.limit >= page.total} onClick={actions.next}>{copy.next}</button>
    <button type="button" className={control} onClick={actions.refresh}>{copy.refreshList}</button>
  </nav>
</>;

const renderListBody = (copy: CatalogCopy, state: ReadState<CatalogPage>, offset: number, actions: ListActions) => {
  if (state.error) return renderFailure(copy.error, copy.retry, actions.refresh);
  if (!state.data) return <p role="status">{copy.loading}</p>;
  return renderResults(copy, state.data, offset, actions);
};

const renderList = (copy: CatalogCopy, state: ReadState<CatalogPage>, draft: string, locale: string, offset: number, actions: ListActions) => <>
  {renderFilters(copy, draft, locale, actions)}
  {renderListBody(copy, state, offset, actions)}
</>;

type StateSetter<T> = React.Dispatch<React.SetStateAction<T>>;

const useCatalogList = (listKey: string, search: string, locale: string, offset: number) => {
  const [state, setState] = useState<ReadState<CatalogPage>>(blank);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setState({ key: listKey, data: null, error: false });
    publicLearningCatalog.list({ search, locale, offset, limit: 20 }, controller.signal)
      .then(data => { if (active) setState({ key: listKey, data, error: false }); })
      .catch(() => { if (active) setState({ key: listKey, data: null, error: true }); });
    return () => { active = false; controller.abort(); };
  }, [listKey, search, locale, offset]);
  return currentRead(state, listKey);
};

const useCatalogDetail = (selection: string | null, detailKey: string) => {
  const [state, setState] = useState<ReadState<CatalogItemDetail>>(blank);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setState({ key: detailKey, data: null, error: false });
    if (selection) {
      publicLearningCatalog.get(selection, controller.signal)
        .then(data => { if (active) setState({ key: detailKey, data, error: false }); })
        .catch(() => { if (active) setState({ key: detailKey, data: null, error: true }); });
    }
    return () => { active = false; controller.abort(); };
  }, [selection, detailKey]);
  return currentRead(state, detailKey);
};

const createListActions = ({
  draft, setDraft, setSearch, setLocale, setOffset, setSelection, setListRefresh,
}: {
  draft: string;
  setDraft: StateSetter<string>;
  setSearch: StateSetter<string>;
  setLocale: StateSetter<string>;
  setOffset: StateSetter<number>;
  setSelection: StateSetter<string | null>;
  setListRefresh: StateSetter<number>;
}): ListActions => ({
  search: event => { event.preventDefault(); setSearch(draft.trim()); setOffset(0); },
  draft: event => setDraft(event.target.value),
  locale: event => { setLocale(event.target.value); setOffset(0); },
  open: setSelection,
  previous: () => setOffset(value => Math.max(0, value - 20)),
  next: () => setOffset(value => value + 20),
  refresh: () => setListRefresh(value => value + 1),
});

export const PersonalLearningCatalog: React.FC = () => {
  const { language } = useLanguage();
  const copy = labels[language];
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [locale, setLocale] = useState('');
  const [offset, setOffset] = useState(0);
  const [listRefresh, setListRefresh] = useState(0);
  const [selection, setSelection] = useState<string | null>(null);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const listKey = JSON.stringify([search, locale, offset, listRefresh, language]);
  const detailKey = JSON.stringify([selection, detailRefresh, language]);
  const page = useCatalogList(listKey, search, locale, offset);
  const detail = useCatalogDetail(selection, detailKey);
  const back = () => { setSelection(null); setListRefresh(value => value + 1); };
  const refreshDetail = () => setDetailRefresh(value => value + 1);
  const actions = createListActions({
    draft, setDraft, setSearch, setLocale, setOffset, setSelection, setListRefresh,
  });
  const content = selection
    ? renderReader(copy, detail, back, refreshDetail)
    : renderList(copy, page, draft, locale, offset, actions);

  return <section lang={language} dir={textDirection(language)} aria-labelledby="personal-learning-title" className="rounded-2xl border border-emerald-700/50 bg-emerald-950/20 p-5 space-y-5">
    <header className="space-y-2">
      <h2 id="personal-learning-title" className="text-xl font-bold text-emerald-300">{copy.title}</h2>
      <p className="text-sm leading-6 text-slate-300">{copy.intro}</p>
    </header>
    {content}
  </section>;
};
