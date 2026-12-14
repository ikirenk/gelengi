import React, { useEffect, useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { LegalNoticeModal } from './LegalNoticeModal';
import type { Term, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

export const AuthModal: React.FC<Props> = ({ open, onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState<Term[]>([]);
  const [selectedTermId, setSelectedTermId] = useState<number | ''>('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [inviteOnly, setInviteOnly] = useState(false);
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [regPasscode, setRegPasscode] = useState('');
  const [kvkkAccepted, setKvkkAccepted] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKvkkAccepted(false);
    setRegPasscode('');
    setError('');
    apiFetch<{ invite_only: boolean; registration_passcode_required?: boolean }>(
      '/api/auth/registration-status'
    )
      .then((d) => {
        setInviteOnly(Boolean(d.invite_only));
        setPasscodeRequired(Boolean(d.registration_passcode_required));
        if (d.invite_only) setMode('login');
      })
      .catch(() => undefined);
    apiFetch<{ terms: Term[] }>('/api/curriculum/terms')
      .then((d) => {
        setTerms(d.terms);
        if (d.terms.length > 0 && selectedTermId === '') {
          setSelectedTermId(d.terms[0].id);
        }
      })
      .catch(() => undefined);
  }, [open]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'register' && !kvkkAccepted) {
      setError('Kayıt olmak için KVKK aydınlatma ve açık rıza onayını işaretlemelisiniz.');
      return;
    }
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'register'
          ? {
              username,
              password,
              selected_term_id: selectedTermId === '' ? null : Number(selectedTermId),
              ...(passcodeRequired ? { registration_passcode: regPasscode.trim() } : {}),
              kvkk_accepted: kvkkAccepted,
            }
          : { username, password };
      const data = await apiFetch<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setStoredToken(data.token);
      onAuthenticated(data.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-clinic-teal" />
            <h2 className="text-lg font-bold">
              {mode === 'login' ? 'Hesaba Giriş' : 'Yeni Hesap Oluştur'}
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

        <p className="mb-4 rounded-lg bg-stone-50 p-3 text-xs text-stone-600 dark:bg-stone-800/70 dark:text-stone-300">
          E-posta veya kişisel bilgi istenmez. Yalnızca kullanıcı adı ve şifre yeterlidir; şifreniz sunucuda sadece hash olarak tutulur. Dilerseniz giriş yapmadan anonim kullanabilirsiniz.
        </p>

        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
              Kullanıcı Adı
            </label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ornek_ogrenci"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
              Şifre
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="En az 6 karakter"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
            />
          </div>

          {mode === 'register' && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
                  Dönem / Staj Seçimi (yalnız buradaki içerikler gösterilir)
                </label>
                <select
                  required
                  value={selectedTermId}
                  onChange={(e) => setSelectedTermId(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
                >
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              {passcodeRequired && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
                    Sınıf / Davet Kodu
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={128}
                    value={regPasscode}
                    onChange={(e) => setRegPasscode(e.target.value)}
                    placeholder="Sınıfta paylaşılan kodu girin"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5 text-[11px] leading-relaxed text-stone-700 dark:border-stone-700 dark:bg-stone-900/60 dark:text-stone-300">
                <input
                  type="checkbox"
                  required
                  checked={kvkkAccepted}
                  onChange={(e) => setKvkkAccepted(e.target.checked)}
                  className="mt-0.5 shrink-0 accent-clinic-teal"
                />
                <span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setLegalOpen(true);
                    }}
                    className="font-semibold text-clinic-teal underline"
                  >
                    KVKK Aydınlatma ve Açık Rıza Metni
                  </button>
                  &apos;ni okudum; takma ad ve çalışma verilerimin yurt dışı sunucuda işlenmesine onay veriyorum.
                </span>
              </label>
            </>
          )}

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-clinic-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {loading ? 'Bekleniyor...' : mode === 'login' ? 'Giriş Yap' : 'Kayıt Ol'}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between border-t border-stone-200 pt-3 text-xs dark:border-stone-700">
          {inviteOnly ? (
            <span className="text-amber-700 dark:text-amber-300">
              Test modu aktif: hesaplar yalnızca yönetici tarafından açılır.
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setKvkkAccepted(false);
                setError('');
              }}
              className="font-medium text-clinic-teal hover:underline"
            >
              {mode === 'login' ? 'Hesabım yok, oluştur' : 'Zaten hesabım var'}
            </button>
          )}
          {!inviteOnly && (
            <button
              type="button"
              onClick={onClose}
              className="text-stone-500 hover:text-stone-800 dark:hover:text-stone-200"
            >
              Anonim devam et
            </button>
          )}
        </div>
      </div>
      <LegalNoticeModal open={legalOpen} onClose={() => setLegalOpen(false)} initialTab="kvkk" />
    </div>
  );
};
