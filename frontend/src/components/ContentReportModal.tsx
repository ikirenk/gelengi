import React, { useEffect, useState } from 'react';
import { CheckCircle2, Flag, X } from 'lucide-react';
import { apiFetch } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
}

type ReportCategory = 'telif' | 'kvkk' | 'yanlis_bilgi' | 'uygunsuz' | 'diger';

const CATEGORY_OPTIONS: Array<{ value: ReportCategory; label: string }> = [
  { value: 'telif', label: 'Telif / FSEK İhlali (Slayt, kitap, görsel vb.)' },
  { value: 'kvkk', label: 'Kişisel Veri / Hasta Gizliliği (KVKK)' },
  { value: 'yanlis_bilgi', label: 'Ciddi Tıbbi / Akademik Hata' },
  { value: 'uygunsuz', label: 'Uygunsuz veya Yetkisiz İçerik' },
  { value: 'diger', label: 'Diğer Uyar-Kaldır Talebi' },
];

export const ContentReportModal: React.FC<Props> = ({ open, onClose }) => {
  const [category, setCategory] = useState<ReportCategory>('telif');
  const [targetRef, setTargetRef] = useState('');
  const [reason, setReason] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedId, setSubmittedId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    setSubmittedId(null);
  }, [open]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; id: number }>('/api/notes/reports', {
        method: 'POST',
        body: JSON.stringify({
          category,
          target_ref: targetRef.trim(),
          reason: reason.trim(),
          contact_note: contactNote.trim(),
        }),
      });
      setSubmittedId(res.id);
      setTargetRef('');
      setReason('');
      setContactNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bildirim gönderilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="İçerik Bildirimi (Uyar-Kaldır)"
    >
      <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flag className="h-5 w-5 text-rose-600" />
            <h2 className="text-lg font-bold">İçerik Bildir (Uyar-Kaldır)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {submittedId !== null ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-clinic-teal" />
              <div>
                <div className="font-bold">Bildiriminiz Kaydedildi (#{submittedId})</div>
                <p className="mt-1 leading-relaxed">
                  Talebiniz yönetici inceleme kuyruğuna iletildi. Telif, kişisel veri veya uygunsuz içerik bildirimleri öncelikli olarak değerlendirilip ilgili içerik yayından kaldırılır.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-clinic-teal py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Kapat
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3 text-xs">
            <p className="rounded-xl bg-stone-50 p-3 leading-relaxed text-stone-600 dark:bg-stone-800/70 dark:text-stone-300">
              Telif hakkı ihlali, kişisel veri/hasta mahremiyeti paylaşımı veya kaldırılmasını istediğiniz bir içerik için buradan anonim ya da iletişim bilgisi bırakarak bildirim gönderebilirsiniz.
            </p>

            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                Bildirim Türü
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ReportCategory)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                İlgili Konu / Kart / Alan (opsiyonel)
              </label>
              <input
                type="text"
                maxLength={200}
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                placeholder="Örn. Dönem 4 Genel Cerrahi — Meme Hastalıkları Ek Not"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                Açıklama (en az 10 karakter)
              </label>
              <textarea
                required
                minLength={10}
                maxLength={2000}
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Kaldırılmasını istediğiniz içeriği ve gerekçeyi kısaca belirtin..."
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                İletişim Bilgisi (isteğe bağlı)
              </label>
              <input
                type="text"
                maxLength={200}
                value={contactNote}
                onChange={(e) => setContactNote(e.target.value)}
                placeholder="Geri dönüş isterseniz e-posta veya kullanıcı adı yazabilirsiniz"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
              />
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-stone-300 px-4 py-2 font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? 'Gönderiliyor...' : 'Bildirimi Gönder'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
