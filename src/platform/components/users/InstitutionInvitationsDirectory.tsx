import React from 'react';
import { Check, CheckCircle2, Clock, Copy, Trash2, XCircle } from 'lucide-react';
import type { Invitation } from '../../types';
import { Badge } from '../Badge';
import { institutionRoleLabel } from './InstitutionUsersDirectory';
import { buildPlatformUrl } from '../../router/platformRouter';

interface InstitutionInvitationsDirectoryProps {
  invitations: Invitation[];
  locale: 'ar' | 'en';
  /** IANA timezone for the selected organization; display UTC if unspecified. */
  timeZone?: string;
  copiedInviteId: string | null;
  onCopy: (invitation: Invitation) => void;
  onRevoke: (invitation: Invitation) => void;
}

const formatInvitationExpiry = (iso: string, locale: 'ar' | 'en', timeZone?: string) => {
  const expires = new Date(iso);
  if (Number.isNaN(expires.getTime())) return locale === 'en' ? 'Unavailable' : 'غير متاح';
  const zone = timeZone || 'UTC';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(expires) + ' (' + zone + ')';
  } catch {
    // Never let a legacy invalid timezone crash invitation management.
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(expires) + ' (UTC)';
  }
};

const invitationIsExpired = (expiresAt: string) => {
  const timestamp = Date.parse(expiresAt);
  return !Number.isFinite(timestamp) || timestamp <= Date.now();
};

const InvitationState = ({ invitation, locale }: { invitation: Invitation; locale: 'ar' | 'en' }) => {
  const isExpired = invitationIsExpired(invitation.expiresAt);
  return invitation.isUsed ? (
    <span className="inline-flex items-center gap-1 text-emerald-300">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {locale === 'en' ? 'Accepted' : 'تم القبول'}
    </span>
  ) : isExpired ? (
    <span className="inline-flex items-center gap-1 text-rose-300">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> {locale === 'en' ? 'Expired' : 'منتهية'}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-amber-300">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {locale === 'en' ? 'Awaiting acceptance' : 'بانتظار القبول'}
    </span>
  );
};

const SecretCode = ({ invitation, locale }: { invitation: Invitation; locale: 'ar' | 'en' }) => {
  // A redeemed or expired invitation no longer needs to expose bearer material.
  if (invitation.isUsed || invitationIsExpired(invitation.expiresAt)) return null;
  const path = buildPlatformUrl('accept-invite', { query: { code: invitation.inviteCode } });
  const inviteLink = typeof window === 'undefined' ? path : new URL(path, window.location.origin).href;
  return (
    <details className="max-w-full text-xs">
      <summary className="cursor-pointer select-none text-slate-300 underline underline-offset-2">{locale === 'en' ? 'Reveal invitation link and code' : 'عرض رابط الدعوة والرمز السري'}</summary>
      <bdi className="mt-2 block max-w-full select-all break-all rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-emerald-300">
        {invitation.inviteCode}
      </bdi>
      <label className="mt-2 block text-slate-400" htmlFor={'invite-link-' + invitation.id}>
        {locale === 'en' ? 'Direct invitation link (select to copy)' : 'رابط الدعوة المباشر (حدده للنسخ)'}
      </label>
      <input
        id={'invite-link-' + invitation.id}
        readOnly
        type="text"
        dir="ltr"
        value={inviteLink}
        onFocus={event => event.currentTarget.select()}
        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 font-mono text-slate-200"
      />
    </details>
  );
};

const InvitationActions = ({
  invitation, locale, copiedInviteId, onCopy, onRevoke,
}: Pick<InstitutionInvitationsDirectoryProps, 'locale' | 'copiedInviteId' | 'onCopy' | 'onRevoke'> & { invitation: Invitation }) => {
  const expired = invitationIsExpired(invitation.expiresAt);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!invitation.isUsed && !expired && (
        <button
          type="button"
          onClick={() => onCopy(invitation)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-emerald-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
          aria-label={(locale === 'en' ? 'Copy invitation link for ' : 'نسخ رابط الدعوة إلى ') + invitation.email}
        >
          {copiedInviteId === invitation.id
            ? <Check className="h-4 w-4" aria-hidden="true" />
            : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copiedInviteId === invitation.id ? (locale === 'en' ? 'Copied' : 'تم النسخ') : (locale === 'en' ? 'Copy link' : 'نسخ الرابط')}
        </button>
      )}
      {!invitation.isUsed && (
        <button
          type="button"
          onClick={() => onRevoke(invitation)}
          className="inline-flex items-center gap-1 rounded-lg border border-rose-800/50 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400"
          aria-label={(locale === 'en' ? 'Revoke invitation for ' : 'إلغاء دعوة ') + invitation.email}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> {locale === 'en' ? 'Revoke invitation' : 'إلغاء الدعوة'}
        </button>
      )}
    </div>
  );
};

export const InstitutionInvitationsDirectory: React.FC<InstitutionInvitationsDirectoryProps> = ({
  invitations, locale, timeZone, copiedInviteId, onCopy, onRevoke,
}) => (
  <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 md:hidden" aria-label={locale === 'en' ? 'Organization invitations' : 'الدعوات المؤسسية'}>
      {invitations.map(invitation => (
        <article key={invitation.id} className="min-w-0 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="min-w-0">
            <h3 className="break-all font-semibold text-white" dir="auto">{invitation.email}</h3>
            {invitation.fullName && <p className="mt-1 text-xs text-slate-400">{invitation.fullName}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={invitation.role === 'ORG_ADMIN' ? 'amber' : invitation.role === 'TEACHER' ? 'emerald' : 'blue'}>
              {institutionRoleLabel(invitation.role, locale)}
            </Badge>
            <InvitationState invitation={invitation} locale={locale} />
          </div>
          <p className="text-xs text-slate-400">{invitation.classroomName || invitation.teacherSpecialization || (locale === 'en' ? 'No academic assignment' : 'بدون تعيين أكاديمي')}</p>
          <p className="text-xs text-slate-400">{locale === 'en' ? 'Expires:' : 'تنتهي في:'} {formatInvitationExpiry(invitation.expiresAt, locale, timeZone)}</p>
          <SecretCode invitation={invitation} locale={locale} />
          <div className="border-t border-slate-800 pt-3">
            <InvitationActions invitation={invitation} locale={locale} copiedInviteId={copiedInviteId} onCopy={onCopy} onRevoke={onRevoke} />
          </div>
        </article>
      ))}
    </div>
    <div className="hidden overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60 md:block">
      <table className="w-full min-w-[880px] text-right text-xs">
        <thead>
          <tr className="border-b border-slate-800 bg-slate-950/40 text-slate-400">
            <th scope="col" className="p-4">{locale === 'en' ? 'Email / name' : 'البريد / الاسم'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Target role' : 'الدور المستهدف'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Section / specialization' : 'الشعبة / التخصص'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Status' : 'الحالة'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Expires' : 'تاريخ الانتهاء'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Code and actions' : 'الرمز والإجراءات'}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/60 text-slate-300">
          {invitations.map(invitation => (
            <tr key={invitation.id} className="align-top hover:bg-slate-800/20">
              <td className="max-w-56 p-4">
                <p className="break-all font-semibold text-white" dir="auto">{invitation.email}</p>
                {invitation.fullName && <p className="mt-1 text-slate-400">{invitation.fullName}</p>}
              </td>
              <td className="p-4">
                <Badge variant={invitation.role === 'ORG_ADMIN' ? 'amber' : invitation.role === 'TEACHER' ? 'emerald' : 'blue'}>
                  {institutionRoleLabel(invitation.role, locale)}
                </Badge>
              </td>
              <td className="p-4">{invitation.classroomName || invitation.teacherSpecialization || '—'}</td>
              <td className="p-4"><InvitationState invitation={invitation} locale={locale} /></td>
              <td className="p-4">{formatInvitationExpiry(invitation.expiresAt, locale, timeZone)}</td>
              <td className="space-y-2 p-4">
                <SecretCode invitation={invitation} locale={locale} />
                <InvitationActions invitation={invitation} locale={locale} copiedInviteId={copiedInviteId} onCopy={onCopy} onRevoke={onRevoke} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);
