import React, { useEffect, useState } from 'react';
import { User as UserIcon, X } from 'lucide-react';
import type { Term, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  terms: Term[];
  activeTermId: number | null;
  onSelectTerm: (termId: number) => Promise<void>;
  onOpenAuth: () => void;
}

export const AccountModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  terms,
  activeTermId,
  onSelectTerm,
  onOpenAuth,
}) => {
  const [selectedId, setSelectedId] = useState<number>(activeTermId || terms[0]?.id || 1);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (open && activeTermId) {
      setSelectedId(activeTermId);
      setMsg('');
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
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
