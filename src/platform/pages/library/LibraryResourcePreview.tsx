import React from 'react';
import { User as UserIcon, Eye, Sparkles, CheckCircle2, Download, ExternalLink } from 'lucide-react';
import { Badge } from '../../components/Badge';
import type { LibraryResource, LibraryResourceType, ResourceActivityAction } from '../../types';

interface LibraryResourcePreviewProps {
  previewResource: LibraryResource;
  getTypeBadgeColor: (type: LibraryResourceType) => string;
  handleRecordActivity: (resource: LibraryResource, action: ResourceActivityAction) => Promise<void>;
  handleDownloadResource: (resource: LibraryResource) => Promise<void>;
  onDismiss: () => void;
}

const renderPreviewMetadata = ({
  previewResource,
  getTypeBadgeColor,
}: Pick<LibraryResourcePreviewProps, 'previewResource' | 'getTypeBadgeColor'>) => (
  <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-950 rounded-2xl border border-slate-800">
    <div className="flex items-center gap-2">
      <Badge
        variant={getTypeBadgeColor(previewResource.resourceType) as React.ComponentProps<typeof Badge>['variant']}
        size="sm"
      >
        {previewResource.resourceType}
      </Badge>
      <span className="text-xs text-slate-400 font-medium">صيغة: {previewResource.format}</span>
    </div>

    <div className="flex items-center gap-3 text-xs text-slate-400">
      <span className="flex items-center gap-1">
        <UserIcon className="w-3.5 h-3.5" />
        <span>{previewResource.authorName || 'المعلم'}</span>
      </span>
      <span className="flex items-center gap-1">
        <Eye className="w-3.5 h-3.5" />
        <span>{previewResource.viewCount} مشاهدة</span>
      </span>
    </div>
  </div>
);

const renderVideoPreview = (previewResource: LibraryResource) => {
  if (previewResource.resourceType !== 'VIDEO' || !previewResource.externalUrl) return null;
  return (
    <div className="aspect-video w-full rounded-2xl overflow-hidden bg-black border border-slate-800">
      <iframe
        src={
          previewResource.externalUrl.includes('watch?v=')
            ? previewResource.externalUrl.replace('watch?v=', 'embed/')
            : previewResource.externalUrl
        }
        className="w-full h-full"
        sandbox="allow-scripts allow-presentation"
        allowFullScreen
        title={previewResource.title}
      />
    </div>
  );
};

const renderInteractivePreview = (previewResource: LibraryResource) => {
  if (previewResource.resourceType !== 'INTERACTIVE' || !previewResource.externalUrl) return null;
  return (
    <div className="h-96 w-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-800">
      <iframe
        src={previewResource.externalUrl}
        sandbox="allow-scripts allow-forms"
        className="w-full h-full"
        title={previewResource.title}
      />
    </div>
  );
};

const renderMediaPreview = (previewResource: LibraryResource) => (
  <>
    {renderVideoPreview(previewResource)}
    {renderInteractivePreview(previewResource)}
  </>
);

const renderResourceDescription = (previewResource: LibraryResource) => (
  <div className="space-y-3">
    <div>
      <h4 className="text-xs font-bold text-slate-400 mb-1">وصف المورد والأهداف التعليمية:</h4>
      <p className="text-xs text-slate-200 leading-relaxed bg-slate-950 p-4 rounded-2xl border border-slate-800">
        {previewResource.description || 'لا يوجد وصف مسجل لهذا المورد.'}
      </p>
    </div>

    {previewResource.aiSummary && (
      <div className="p-4 rounded-2xl bg-purple-950/30 border border-purple-900/40 space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-purple-300">
          <Sparkles className="w-4 h-4 text-purple-400" />
          <span>الملخص التعليمي الذكي (AI Augmented):</span>
        </div>
        <p className="text-xs text-purple-200 leading-relaxed">{previewResource.aiSummary}</p>
      </div>
    )}
  </div>
);

const renderPreviewActions = ({
  previewResource,
  handleRecordActivity,
  handleDownloadResource,
  onDismiss,
}: Omit<LibraryResourcePreviewProps, 'getTypeBadgeColor'>) => (
  <div className="flex items-center justify-between pt-3 border-t border-slate-800">
    <button
      onClick={() => handleRecordActivity(previewResource, 'COMPLETED')}
      className="px-4 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-bold flex items-center gap-2 transition"
    >
      <CheckCircle2 className="w-4 h-4" />
      <span>تسجيل إتمام الدراسة / النشاط</span>
    </button>

    <div className="flex items-center gap-2">
      {previewResource.storageObjectId && (
        <button
          onClick={() => handleDownloadResource(previewResource)}
          className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 flex items-center gap-2"
        >
          <Download className="h-4 w-4" />
          <span>فتح الملف / تنزيله</span>
        </button>
      )}
      {previewResource.externalUrl && (
        <a
          href={previewResource.externalUrl}
          target="_blank"
          rel="noreferrer"
          onClick={() => handleRecordActivity(previewResource, 'DOWNLOADED')}
          className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 font-bold text-xs flex items-center gap-2 hover:bg-cyan-400 transition"
        >
          <ExternalLink className="w-4 h-4" />
          <span>فتح الرابط المباشر / تحميل</span>
        </a>
      )}
      <button
        onClick={onDismiss}
        className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 text-xs font-semibold transition"
      >
        إغلاق
      </button>
    </div>
  </div>
);

export const LibraryResourcePreview = (props: LibraryResourcePreviewProps) => (
  <div className="space-y-5">
    {renderPreviewMetadata(props)}
    {renderMediaPreview(props.previewResource)}
    {renderResourceDescription(props.previewResource)}
    {renderPreviewActions(props)}
  </div>
);
