import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '../components/Modal';
import type { PlatformLocale } from '../components/usePlatformLocale.ts';

const CONFIRM_COPY = {
  en: { title: 'Confirm organization action', label: 'Confirm action', cancel: 'Cancel', confirm: 'Confirm' },
  ar: { title: 'تأكيد إجراء المؤسسة', label: 'تأكيد الإجراء', cancel: 'إلغاء', confirm: 'تأكيد' },
};

type ConfirmationDialogProps = {
  message: string | null;
  locale: PlatformLocale;
  respond: (approved: boolean) => void;
};

const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({ message, locale, respond }) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (message !== null) cancelRef.current?.focus();
  }, [message]);
  if (message === null) return null;
  const copy = CONFIRM_COPY[locale];

  return (
    <Modal isOpen onClose={() => respond(false)} title={copy.title} maxWidth="md">
      <div role="alertdialog" aria-modal="true" aria-label={copy.label} className="space-y-5">
        <p className="whitespace-pre-wrap text-sm text-slate-200">{message}</p>
        <div className="flex flex-wrap justify-end gap-3">
          <button ref={cancelRef} type="button" onClick={() => respond(false)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-200">{copy.cancel}</button>
          <button type="button" onClick={() => respond(true)} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white">{copy.confirm}</button>
        </div>
      </div>
    </Modal>
  );
};

/** Shared confirmation for tenant-sensitive destructive user actions. */
export const useInstitutionActionConfirmation = (scope: string, locale: PlatformLocale) => {
  const [message, setMessage] = useState<string | null>(null);
  const pendingRef = useRef<((approved: boolean) => void) | null>(null);

  useEffect(() => {
    setMessage(null);
    return () => {
      // Reject pending confirmations after tenant or account changes.
      pendingRef.current?.(false);
      pendingRef.current = null;
    };
  }, [scope]);

  const confirmAction = useCallback((nextMessage: string): Promise<boolean> => new Promise(resolve => {
    pendingRef.current?.(false);
    pendingRef.current = resolve;
    setMessage(nextMessage);
  }), []);

  const respond = (approved: boolean) => {
    const resolve = pendingRef.current;
    pendingRef.current = null;
    setMessage(null);
    resolve?.(approved);
  };

  const confirmationModal = <ConfirmationDialog message={message} locale={locale} respond={respond} />;

  return { confirmAction, confirmationModal };
};
