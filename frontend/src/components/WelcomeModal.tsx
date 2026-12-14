import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  LogIn,
  MoreVertical,
  Share,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { LegalNoticeModal } from './LegalNoticeModal';
import type { Term, User } from '../types';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  terms: Term[];
  activeTermId: number | null;
  onSelectTerm: (termId: number) => void;
  onAuthenticated: (user: User) => void;
  deferredPrompt: BeforeInstallPromptEvent | null;
  onInstallAccepted: () => void;
  initialFocus?: 'auth' | 'install';
}

export const ONBOARDED_KEY = 'gelengi_onboarded';

export const WelcomeModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  terms,
  activeTermId,
  onSelectTerm,
  onAuthenticated,
  deferredPrompt,
  onInstallAccepted,
  initialFocus = 'auth',
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [selectedTermId, setSelectedTermId] = useState<number | ''>(activeTermId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteOnly, setInviteOnly] = useState(false);
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [regPasscode, setRegPasscode] = useState('');
  const [kvkkAccepted, setKvkkAccepted] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);

  const isIos = useMemo(
    () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent),
    []
  );
  const [guideTab, setGuideTab] = useState<'ios' | 'android'>(() => (isIos ? 'ios' : 'android'));

  const isStandalone = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true
    );
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setKvkkAccepted(false);
    setRegPasscode('');
    setError(null);
    apiFetch<{ invite_only: boolean; registration_passcode_required?: boolean }>(
      '/api/auth/registration-status'
    )
      .then((d) => {
        setInviteOnly(Boolean(d.invite_only));
        setPasscodeRequired(Boolean(d.registration_passcode_required));
        if (d.invite_only) setMode('login');
      })
      .catch(() => undefined);
    if (activeTermId) {
      setSelectedTermId(activeTermId);
    } else if (terms.length > 0 && !selectedTermId) {
      const gc = terms.find((t) => t.code === 'D4-GC');
      setSelectedTermId(gc?.id ?? terms[0].id);
    }
  }, [open, activeTermId, terms]);

  if (!open) return null;

  const markOnboardedAndClose = () => {
    localStorage.setItem(ONBOARDED_KEY, '1');
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'register' && !kvkkAccepted) {
      setError('Kayıt olmak için KVKK aydınlatma ve açık rıza onayını işaretlemelisiniz.');
      return;
    }
    setBusy(true);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        mode === 'login'
          ? { username, password }
          : {
              username,
              password,
              selected_term_id: selectedTermId === '' ? null : Number(selectedTermId),
              ...(passcodeRequired ? { registration_passcode: regPasscode.trim() } : {}),
              kvkk_accepted: kvkkAccepted,
            };
      const data = await apiFetch<{ user: User; token: string }>(path, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setStoredToken(data.token);
      localStorage.setItem(ONBOARDED_KEY, '1');
      onAuthenticated(data.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const handleContinueAnon = () => {
    if (selectedTermId !== '') {
      onSelectTerm(Number(selectedTermId));
    }
    markOnboardedAndClose();
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const res = await deferredPrompt.userChoice;
    if (res.outcome === 'accepted') {
      onInstallAccepted();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Gelengi Giriş ve Kurulum"
    >
      <div className="my-4 w-full max-w-3xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-stone-800 dark:bg-stone-900">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-stone-200 pb-3 dark:border-stone-800">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
              {initialFocus === 'install' ? "Gelengi'yi Ana Ekrana Ekle" : "Gelengi'ye Hoş Geldin"}
            </h2>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              Ders notları, QR yoklama hatırlatıcısı, çıkmış kartları ve sözlü çalışması için giriş yapabilir veya anonim devam edebilirsin.
            </p>
          </div>
          <button
            type="button"
            onClick={markOnboardedAndClose}
            aria-label="Kapat"
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className={`grid gap-5 ${user ? 'grid-cols-1' : 'md:grid-cols-2'}`}>
          {!user ? (
            <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-stone-800 dark:bg-stone-950/60">
              <div className="mb-3 flex rounded-xl bg-stone-200/70 p-1 dark:bg-stone-800">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                    mode === 'login'
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Giriş Yap
                </button>
                {!inviteOnly ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                      mode === 'register'
                        ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Kayıt Ol
                  </button>
                ) : (
                  <span className="flex flex-1 items-center justify-center px-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Test Modu (Sadece Admin)
                  </span>
                )}
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600 dark:text-stone-300">
                    Kullanıcı adı / takma ad
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ör. intern_ali"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600 dark:text-stone-300">
                    Parola
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="En az 6 karakter"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>

                {mode === 'register' && (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-stone-600 dark:text-stone-300">
                        Dönem / Staj
                      </label>
                      <select
                        value={selectedTermId}
                        onChange={(e) => setSelectedTermId(e.target.value ? Number(e.target.value) : '')}
                        className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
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
                        <label className="mb-1 block text-xs font-semibold text-stone-600 dark:text-stone-300">
                          Sınıf / Davet Kodu
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={128}
                          value={regPasscode}
                          onChange={(e) => setRegPasscode(e.target.value)}
                          placeholder="Sınıfta paylaşılan kodu girin"
                          className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
                        />
                      </div>
                    )}

                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 bg-white p-2.5 text-[11px] leading-relaxed text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300">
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
                          KVKK Aydınlatma Metni
                        </button>
                        &apos;ni okudum; takma ad ve çalışma verilerimin yurt dışı sunucuda işlenmesine onay veriyorum.
                      </span>
                    </label>
                  </>
                )}

                {error && (
                  <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-clinic-teal py-2.5 text-sm font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                >
                  {busy ? 'Gönderiliyor...' : mode === 'login' ? 'Giriş Yap' : 'Kayıt Ol ve Başla'}
                </button>
              </form>

              <p className="mt-2 text-[11px] text-stone-500 dark:text-stone-400">
                Bu cihaz oturumu hatırlar; sonraki açılışlarda yeniden giriş gerekmez.
              </p>

              {!inviteOnly && (
                <button
                  type="button"
                  onClick={handleContinueAnon}
                  className="mt-3 w-full rounded-xl border border-stone-300 bg-white py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  Kayıtsız / Anonim Devam Et
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>@{user.username} olarak oturumun açık.</span>
              </div>
              <span className="text-[11px] opacity-80">Çalışma ilerlemen ve kart tekrarların kaydediliyor.</span>
            </div>
          )}

          {/* PWA Ana Ekrana Ekleme Aşamaları */}
          <div className="flex flex-col justify-between rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-stone-800 dark:bg-stone-950/60">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-clinic-teal" />
                  <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                    Uygulamayı Ana Ekrana Ekle (PWA)
                  </h3>
                </div>
                {isStandalone && (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
                    Yüklü
                  </span>
                )}
              </div>

              {isStandalone ? (
                <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200">
                  Gelengi şu an cihazının ana ekranından uygulama olarak çalışıyor.
                </p>
              ) : (
                <p className="mb-3 text-xs text-stone-600 dark:text-stone-400">
                  Ana ekrana ekleyerek tarayıcı çubuğu olmadan tam ekran kullanabilir ve ders saati QR yoklama bildirimlerini alabilirsin.
                </p>
              )}

              {deferredPrompt && !isStandalone && (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-2.5 text-xs font-bold text-white hover:bg-amber-700"
                >
                  <Download className="h-4 w-4" />
                  Tek Dokunuşla Uygulamayı Kur
                </button>
              )}

              <div className="mb-3 flex rounded-xl bg-stone-200/70 p-1 dark:bg-stone-800">
                <button
                  type="button"
                  onClick={() => setGuideTab('android')}
                  className={`flex-1 rounded-lg py-1 text-xs font-bold transition ${
                    guideTab === 'android'
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  Android (Chrome)
                </button>
                <button
                  type="button"
                  onClick={() => setGuideTab('ios')}
                  className={`flex-1 rounded-lg py-1 text-xs font-bold transition ${
                    guideTab === 'ios'
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  iPhone / iPad (Safari)
                </button>
              </div>

              {guideTab === 'android' ? (
                <ol className="space-y-2 text-xs text-stone-700 dark:text-stone-300">
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      1
                    </span>
                    <span>
                      Sağ üst köşedeki tarayıcı menüsüne (<MoreVertical className="inline h-3.5 w-3.5 align-text-bottom" />) dokun (veya destekleniyorsa yukarıdaki kur butonunu kullan).
                    </span>
                  </li>
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      2
                    </span>
                    <span>
                      Menüden <strong>Uygulamayı yükle</strong> veya <strong>Ana ekrana ekle</strong> seçeneğini seç.
                    </span>
                  </li>
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      3
                    </span>
                    <span>
                      Çıkan pencerede <strong>Yükle</strong> diyerek onayla; Gelengi simgesi ana ekranına eklenir.
                    </span>
                  </li>
                </ol>
              ) : (
                <ol className="space-y-2 text-xs text-stone-700 dark:text-stone-300">
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      1
                    </span>
                    <span>
                      Gelengi bağlantısını <strong>Safari</strong> ile aç (uygulama içi tarayıcılarda bu seçenek çıkmaz).
                    </span>
                  </li>
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      2
                    </span>
                    <span>
                      Alt çubuktaki <strong>Paylaş</strong> (<Share className="inline h-3.5 w-3.5 align-text-bottom" />) simgesine dokun.
                    </span>
                  </li>
                  <li className="flex items-start gap-2 rounded-lg bg-white p-2.5 shadow-2xs dark:bg-stone-900">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-clinic-teal text-[11px] font-bold text-white">
                      3
                    </span>
                    <span>
                      Aşağı kaydırıp <strong>Ana Ekrana Ekle</strong> seçeneğine dokun ve sağ üstten <strong>Ekle</strong>&apos;yi onayla.
                    </span>
                  </li>
                </ol>
              )}
            </div>

            {user && (
              <button
                type="button"
                onClick={markOnboardedAndClose}
                className="mt-4 w-full rounded-xl bg-stone-900 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-stone-100 dark:text-stone-900"
              >
                Tamam, Uygulamaya Dön
              </button>
            )}
          </div>
        </div>
      </div>
      <LegalNoticeModal open={legalOpen} onClose={() => setLegalOpen(false)} initialTab="kvkk" />
    </div>
  );
};
