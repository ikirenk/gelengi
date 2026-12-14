import React, { useEffect, useState } from 'react';
import { Trash2, User as UserIcon, X } from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import type { Term, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  terms: Term[];
  activeTermId: number | null;
  onSelectTerm: (termId: number) => Promise<void>;
  onOpenAuth: () => void;
  onAccountDeleted?: () => void;
}

export const AccountModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  terms,
  activeTermId,
  onSelectTerm,
  onOpenAuth,
  onAccountDeleted,
}) => {
  const [selectedId, setSelectedId] = useState<number>(activeTermId || terms[0]?.id || 1);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePass, setDeletePass] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState('');

  useEffect(() => {
    if (open) {
      if (activeTermId) setSelectedId(activeTermId);
      setMsg('');
      setDeleteOpen(false);
      setDeletePass('');
      setDeleteConfirm(false);
      setDeleteErr('');
    }
  }, [open, activeTermId]);

  if (!open) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      await onSelectTerm(selectedId);
      setMsg('Seçili dönem/staj güncellendi.');
      setTimeout(onClose, 500);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Güncellenemedi.');
    } finally {
      setSaving(false);
    }
  };

  const roleLabels = user?.roles.map((r) => {
    if (r.role === 'admin') return 'Yönetici (Admin)';
    if (r.role === 'moderator') return `Moderatör (Dönem #${r.term_id})`;
    return `Çıkmış Kontrol Ekibi (Dönem #${r.term_id})`;
  });

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteConfirm) return;
    setDeleteErr('');
    setDeleteBusy(true);
    try {
      await apiFetch('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePass }),
      });
      setStoredToken(null);
      onAccountDeleted?.();
      onClose();
    } catch (err) {
      setDeleteErr(err instanceof Error ? err.message : 'Hesap silinemedi.');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserIcon className="h-5 w-5 text-clinic-teal" />
            <h2 className="text-lg font-bold">
              {user ? `Hesap: ${user.username}` : 'Dönem / Staj Seçimi'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {user && roleLabels && roleLabels.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-1.5">
            {roleLabels.map((lbl, idx) => (
              <span
                key={idx}
                className="rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
              >
                {lbl}
              </span>
            ))}
          </div>
        )}

        <form onSubmit={save} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
              Çalıştığın Dönem / Staj
            </label>
            <p className="mb-2 text-xs text-stone-500">
              Uygulamada yalnızca burada seçtiğin dönem veya stajın dersleri, flashcardları ve soruları görünür. Sözlü bölümü yalnız stajlarda açılır.
            </p>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.kind === 'staj' ? 'Staj — Sözlü açık' : 'Dönem'})
                </option>
              ))}
            </select>
          </div>

          {msg && <p className="text-xs font-semibold text-clinic-teal">{msg}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-clinic-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {saving ? 'Kaydediliyor...' : 'Seçimi Uygula'}
          </button>
        </form>

        {user && (
          <div className="mt-5 border-t border-stone-200 pt-4 dark:border-stone-800">
            {!deleteOpen ? (
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hesabımı Kalıcı Sil (KVKK Madde 11)
              </button>
            ) : (
              <form
                onSubmit={handleDeleteAccount}
                className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs dark:border-rose-900 dark:bg-rose-950/30"
              >
                <div className="font-bold text-rose-800 dark:text-rose-200">
                  Hesabı Kalıcı Olarak Sil
                </div>
                <p className="leading-relaxed text-rose-700 dark:text-rose-300">
                  Bu işlem geri alınamaz. Tüm kişisel notların, çizimlerin, çalışma ilerlemen, flashcard/sözlü tekrarların, favorilerin ve çalışma listelerin kalıcı olarak silinir.
                </p>
                <input
                  type="password"
                  required
                  value={deletePass}
                  onChange={(e) => setDeletePass(e.target.value)}
                  placeholder="Onay için mevcut şifreniz"
                  className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs focus:border-rose-500 focus:outline-none dark:border-rose-800 dark:bg-stone-900"
                />
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-rose-800 dark:text-rose-200">
                  <input
                    type="checkbox"
                    required
                    checked={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-rose-600"
                  />
                  <span>
                    Hesabımın ve tüm kişisel çalışma verilerimin kalıcı olarak silinmesini onaylıyorum.
                  </span>
                </label>
                {deleteErr && (
                  <p className="font-semibold text-rose-700 dark:text-rose-300">{deleteErr}</p>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteOpen(false);
                      setDeletePass('');
                      setDeleteConfirm(false);
                      setDeleteErr('');
                    }}
                    className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="submit"
                    disabled={deleteBusy || !deleteConfirm}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {deleteBusy ? 'Siliniyor...' : 'Kalıcı Olarak Sil'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {!user && (
          <div className="mt-4 border-t border-stone-200 pt-3 text-center text-xs dark:border-stone-700">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAuth();
              }}
              className="font-semibold text-clinic-teal hover:underline"
            >
              Hesapla giriş yap veya kayıt ol
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
