import React, { useEffect, useRef, useState } from 'react';
import { platformApi } from '../services/api.ts';
import type { CatalogItemSummary } from '../types.ts';
import { Search, BookOpen, Clock, ArrowRight } from 'lucide-react';
import { usePlatformRouter } from '../router/usePlatformRouter.ts';
import { usePlatformAuth } from '../context/PlatformAuthContext';

const PAGE_SIZE = 20;

const CatalogCard: React.FC<{
  item: CatalogItemSummary;
  onSelect: (id: string) => void;
}> = ({ item, onSelect }) => {
  const publishedDate = new Date(item.publishedAt).toLocaleDateString('ar');
  const kindBadge = item.kind === 'COURSE' ? 'دورة' : item.kind === 'LESSON' ? 'درس' : item.kind;

  return (
    <article className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 hover:border-indigo-500/50 hover:bg-slate-800/50 transition-colors group">
      <div className="space-y-2">
        <div className="flex justify-between items-start gap-2">
          <span className="text-xs font-medium px-2 py-1 bg-indigo-500/10 text-indigo-400 rounded-md">
            {kindBadge}
          </span>
          <span className="text-xs text-slate-500 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {publishedDate}
          </span>
        </div>
        <h2 className="text-xl font-bold group-hover:text-indigo-400 transition-colors"><button type="button" onClick={() => onSelect(item.id)} className="text-start hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400">{item.title}</button></h2>
        {item.summary ? (
          <p className="text-sm text-slate-400 line-clamp-2 leading-relaxed">{item.summary}</p>
        ) : null}
      </div>

      <div className="pt-4 border-t border-slate-800 flex justify-between items-center text-xs text-slate-500">
        <span>الإصدار {item.version}</span>
        <span className="px-2 py-1 bg-slate-800 rounded-md">{item.licenseType}</span>
      </div>
    </article>
  );
};

export const PublicCatalogPage: React.FC = () => {
  const { navigate } = usePlatformRouter();
  const { isAuthenticated } = usePlatformAuth();
  const [items, setItems] = useState<CatalogItemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [locale, setLocale] = useState('');
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const activeSearchRef = useRef('');
  const localeRef = useRef('');
  const nextOffsetRef = useRef(0);
  const pagePendingRef = useRef(false);
  const [hasMore, setHasMore] = useState(false);

  const fetchCatalog = async (search = '', requestedLocale = localeRef.current) => {
    const normalizedSearch = search.trim();
    const requestId = ++requestSequence.current;
    activeSearchRef.current = normalizedSearch;
    localeRef.current = requestedLocale;
    nextOffsetRef.current = 0;
    pagePendingRef.current = false;
    setLoadingMore(false);
    setHasMore(false);
    setActiveSearch(normalizedSearch);
    setLoading(true);
    setPageError(null);
    setError(null);
    try {
      const res = await platformApi.getPublicCatalog({ search: normalizedSearch, locale: requestedLocale, limit: PAGE_SIZE, offset: 0 });
      if (requestId === requestSequence.current) {
        setItems(res.data);
        setTotal(res.total);
        nextOffsetRef.current = res.data.length;
        setHasMore(res.data.length > 0 && nextOffsetRef.current < res.total);
      }
    } catch {
      if (requestId === requestSequence.current) {
        setItems([]);
        setTotal(0);
        setError('تعذر تحميل الفهرس التعليمي. يرجى المحاولة لاحقاً.');
      }
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  };

  const loadMore = async () => {
    if (loading || pagePendingRef.current || !hasMore) return;
    const requestId = requestSequence.current;
    const offset = nextOffsetRef.current;
    pagePendingRef.current = true;
    setLoadingMore(true);
    setPageError(null);
    try {
      const res = await platformApi.getPublicCatalog({ search: activeSearchRef.current, locale: localeRef.current, limit: PAGE_SIZE, offset });
      if (requestId === requestSequence.current) {
        setItems(current => {
          const knownIds = new Set(current.map(item => item.id));
          return [...current, ...res.data.filter(item => !knownIds.has(item.id))];
        });
        setTotal(res.total);
        nextOffsetRef.current = offset + res.data.length;
        setHasMore(res.data.length > 0 && nextOffsetRef.current < res.total);
      }
    } catch {
      if (requestId === requestSequence.current) setPageError('تعذر تحميل المزيد من المحتوى. حاول مجددًا.');
    } finally {
      if (requestId === requestSequence.current) {
        pagePendingRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    void fetchCatalog();
    return () => { requestSequence.current++; };
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchCatalog(searchQuery, locale);
  };

  return (
    <main dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-6xl mx-auto space-y-8">
        <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <button
              onClick={() => { if (isAuthenticated) navigate('personal'); else window.location.assign('/platform'); }}
              className="text-slate-400 hover:text-white flex items-center gap-2 text-sm mb-4"
            >
              <ArrowRight className="w-4 h-4" />
              {isAuthenticated ? 'العودة إلى مساحتي الشخصية' : 'العودة إلى بداية رتقاء'}
            </button>
            <h1 className="text-3xl font-bold flex items-center gap-3">
              <BookOpen className="w-8 h-8 text-indigo-400" />
              منصة التعلم العامة
            </h1>
            <p className="text-slate-400">تصفح المحتوى التعليمي المفتوح والمتاح للجميع.</p>
          </div>

          <form onSubmit={handleSearch} className="flex flex-wrap gap-2 w-full md:w-auto">
            <select
              aria-label="لغة المحتوى"
              value={locale}
              onChange={(event) => {
                const nextLocale = event.target.value;
                setLocale(nextLocale);
                void fetchCatalog(searchQuery, nextLocale);
              }}
              className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">جميع اللغات</option>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
            <div className="relative flex-grow">
              <input
                type="search"
                aria-label="البحث في الفهرس التعليمي"
                placeholder="ابحث في الفهرس..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-4 py-2 text-sm focus:outline-none focus:border-indigo-500"
              />
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
            </div>
            <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
              بحث
            </button>
          </form>
        </header>

        {error ? (
          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-300 p-4 rounded-xl text-sm">
            <p role="alert">{error}</p>
            <button type="button" onClick={() => void fetchCatalog(activeSearch)} className="mt-3 min-h-11 rounded-lg border border-rose-400/40 px-4 py-2 font-semibold hover:bg-rose-500/10">إعادة المحاولة</button>
          </div>
        ) : null}

        {loading ? (
          <div className="flex justify-center items-center py-20">
            <div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full" />
          </div>
        ) : error ? null : items.length === 0 ? (
          <div className="text-center py-20 bg-slate-900/50 rounded-2xl border border-slate-800">
            <BookOpen className="w-12 h-12 text-slate-600 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-slate-300">لا يوجد محتوى متاح</h3>
            <p className="text-sm text-slate-500 mt-1">{activeSearch ? 'لا توجد نتائج تطابق عبارة البحث.' : 'لم يتم نشر محتوى عام بعد.'}</p>
            {activeSearch && <button type="button" className="mt-4 rounded-lg border border-slate-600 px-4 py-2" onClick={() => { setSearchQuery(''); void fetchCatalog(); }}>مسح البحث</button>}
          </div>
        ) : (
          <div className="space-y-6">
            <p className="text-sm text-slate-400" role="status">عرض {items.length} من {total} مادة تعليمية</p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {items.map((item) => (
                <CatalogCard
                  key={item.id}
                  item={item}
                  onSelect={(selectedId) => navigate('catalog-item', { id: selectedId })}
                />
              ))}
            </div>
            {pageError && <p role="alert" className="text-sm text-rose-300">{pageError}</p>}
            {hasMore && (
              <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="min-h-11 w-full rounded-xl border border-indigo-400/40 px-4 py-3 font-semibold text-indigo-200 hover:bg-indigo-500/10 disabled:opacity-50">
                {loadingMore ? 'جاري تحميل المزيد...' : 'عرض المزيد من المحتوى'}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
};
