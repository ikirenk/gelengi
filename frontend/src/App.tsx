import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BookOpen,
  BrainCircuit,
  ClipboardList,
  Flame,
  Home,
  Lightbulb,
  LogIn,
  LogOut,
  Mic,
  Moon,
  Search,
  Shield,
  ShieldAlert,
  Smartphone,
  Stethoscope,
  Sun,
} from 'lucide-react';
import { apiFetch, setStoredToken } from './api';
import { AuthModal } from './components/AuthModal';
import { AccountModal } from './components/AccountModal';
import { ClinicalToolsModal } from './components/ClinicalToolsModal';
import { ContentReportModal } from './components/ContentReportModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { InstallPrompt } from './components/InstallPrompt';
import { LegalNoticeModal } from './components/LegalNoticeModal';
import { PomodoroWidget } from './components/PomodoroWidget';
import { QrReminderBar } from './components/QrReminderBar';
import {
  ONBOARDED_KEY,
  WelcomeModal,
  type BeforeInstallPromptEvent,
} from './components/WelcomeModal';
import {
  clearReadingProgressCache,
  flushPendingReadingProgressPushes,
  getAnonSelectedTermId,
  pullAllReadingProgressFromServer,
  setAnonSelectedTermId,
  setReadingSyncUserId,
} from './storage';
import { DashboardPage, type NavTab } from './modules/DashboardPage';
import { SyllabusPage } from './modules/SyllabusPage';
import { TopicDetailPage } from './modules/TopicDetailPage';
import { FlashcardsPage } from './modules/FlashcardsPage';
import { OralSimulatorPage } from './modules/OralSimulatorPage';
import { HighYieldPage } from './modules/HighYieldPage';
import { HarvestPage } from './modules/HarvestPage';
import { FeaturesPage } from './modules/FeaturesPage';
import { ModerationPage } from './modules/ModerationPage';
import { AdminPage } from './modules/AdminPage';
import type { Term, User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [terms, setTerms] = useState<Term[]>([]);
  const [anonTermId, setAnonTermId] = useState<number | null>(() => getAnonSelectedTermId());
  const [tab, setTab] = useState<NavTab>('dashboard');
  const [activeTopicId, setActiveTopicId] = useState<number | null>(null);
  const returnScrollYRef = useRef<number | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [welcomeFocus, setWelcomeFocus] = useState<'auth' | 'install'>('auth');
  const [legalTab, setLegalTab] = useState<'kvkk' | 'disclaimer' | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [clinicalOpen, setClinicalOpen] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [anonDisabled, setAnonDisabled] = useState(false);
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [maintenanceAdminOnly, setMaintenanceAdminOnly] = useState(false);
  const [audioUploadHidden, setAudioUploadHidden] = useState(false);
  const [gateMode, setGateMode] = useState<'login' | 'register'>('login');
  const [gateUser, setGateUser] = useState('');
  const [gatePass, setGatePass] = useState('');
  const [gateTermId, setGateTermId] = useState<number | ''>('');
  const [gatePasscode, setGatePasscode] = useState('');
  const [gateKvkk, setGateKvkk] = useState(false);
  const [gateError, setGateError] = useState('');
  const [gateBusy, setGateBusy] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [dark, setDark] = useState(() => localStorage.getItem('gelengi_theme') === 'dark');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('gelengi_theme', dark ? 'dark' : 'light');
    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', dark ? '#000000' : '#ffffff');
    }
  }, [dark]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const loadTerms = async () => {
    const d = await apiFetch<{ terms: Term[] }>('/api/curriculum/terms');
    setTerms(d.terms);
    if (d.terms.length > 0) {
      setGateTermId((prev) =>
        prev !== '' ? prev : d.terms.find((t) => t.code === 'D4-GC')?.id ?? d.terms[0].id
      );
    }
  };

  const checkRegistrationStatus = async (): Promise<{ inviteOnly: boolean; maintenanceAdminOnly: boolean }> => {
    try {
      const d = await apiFetch<{
        invite_only: boolean;
        anon_access_disabled?: boolean;
        registration_passcode_required?: boolean;
        audio_upload_hidden?: boolean;
        maintenance_admin_only?: boolean;
      }>('/api/auth/registration-status');
      const active = Boolean(d.invite_only);
      const maint = Boolean(d.maintenance_admin_only);
      setTestMode(active);
      setAnonDisabled(Boolean(d.anon_access_disabled));
      setPasscodeRequired(Boolean(d.registration_passcode_required));
      setMaintenanceAdminOnly(maint);
      setAudioUploadHidden(Boolean(d.audio_upload_hidden));
      return { inviteOnly: active, maintenanceAdminOnly: maint };
    } catch {
      return { inviteOnly: false, maintenanceAdminOnly: false };
    }
  };

  useEffect(() => {
    const onSettingsUpdated = () => {
      checkRegistrationStatus().catch(() => undefined);
    };
    window.addEventListener('gelengi:settings-updated', onSettingsUpdated);
    return () => window.removeEventListener('gelengi:settings-updated', onSettingsUpdated);
  }, []);

  useEffect(() => {
    Promise.all([
      checkRegistrationStatus(),
      apiFetch<{ user: User | null; token?: string }>('/api/auth/me')
        .then((res) => {
          if (res.user && res.token) {
            setStoredToken(res.token);
          }
          setUser(res.user);
          return res.user;
        })
        .catch(() => null),
    ])
      .then(([statusFlags, loggedUser]) => {
        if ((loggedUser && (!statusFlags.maintenanceAdminOnly || loggedUser.isAdmin)) || (!statusFlags.inviteOnly && !statusFlags.maintenanceAdminOnly)) {
          loadTerms().catch(() => undefined);
        }
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    setReadingSyncUserId(user?.id ?? null);
    if (!user?.id) return;
    pullAllReadingProgressFromServer(true).catch(() => undefined);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        pullAllReadingProgressFromServer().catch(() => undefined);
      }
    };
    const onFocus = () => {
      pullAllReadingProgressFromServer().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!authChecked) return;
    if (
      !user &&
      !testMode &&
      !anonDisabled &&
      !maintenanceAdminOnly &&
      localStorage.getItem(ONBOARDED_KEY) !== '1'
    ) {
      setWelcomeFocus('auth');
      setWelcomeOpen(true);
    }
  }, [authChecked, user, testMode, anonDisabled, maintenanceAdminOnly]);

  const activeTermId =
    (user?.selected_term_id && terms.some((t) => t.id === user.selected_term_id)
      ? user.selected_term_id
      : null) ??
    (anonTermId && terms.some((t) => t.id === anonTermId) ? anonTermId : null) ??
    terms.find((t) => t.code === 'D4-GC')?.id ??
    terms[0]?.id ??
    null;

  const activeTerm = terms.find((t) => t.id === activeTermId) || null;
  const isStaj = activeTerm?.kind === 'staj';

  // Dönem seçiliyken sözlü sekmesindeyse ana sayfaya al
  useEffect(() => {
    if (tab === 'oral' && activeTerm && activeTerm.kind !== 'staj') {
      setTab('dashboard');
    }
    if (tab === 'admin' && !user?.isAdmin) {
      setTab('dashboard');
    }
  }, [tab, activeTerm?.id, activeTerm?.kind, user?.isAdmin]);

  const handleSelectTerm = async (termId: number) => {
    if (user) {
      const res = await apiFetch<{ user: User }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ selected_term_id: termId }),
      });
      setUser(res.user);
    } else {
      setAnonSelectedTermId(termId);
      setAnonTermId(termId);
    }
    returnScrollYRef.current = null;
    setActiveTopicId(null);
  };

  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setReadingSyncUserId(null);
    clearReadingProgressCache();
    setStoredToken(null);
    setUser(null);
    returnScrollYRef.current = null;
    setActiveTopicId(null);
    checkRegistrationStatus().catch(() => undefined);
  };

  const submitGateAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError('');
    const isReg = anonDisabled && !testMode && !maintenanceAdminOnly && gateMode === 'register';
    if (isReg && !gateKvkk) {
      setGateError('Kayıt olmak için KVKK aydınlatma ve açık rıza onayını işaretlemelisiniz.');
      return;
    }
    setGateBusy(true);
    try {
      const endpoint = isReg ? '/api/auth/register' : '/api/auth/login';
      const body = isReg
        ? {
            username: gateUser,
            password: gatePass,
            selected_term_id: gateTermId === '' ? null : Number(gateTermId),
            ...(passcodeRequired ? { registration_passcode: gatePasscode.trim() } : {}),
            kvkk_accepted: gateKvkk,
          }
        : { username: gateUser, password: gatePass };
      const data = await apiFetch<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setStoredToken(data.token);
      setUser(data.user);
      setGatePass('');
      setGatePasscode('');
      loadTerms().catch(() => undefined);
    } catch (err) {
      setGateError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setGateBusy(false);
    }
  };

  const openTopic = (topicId: number) => {
    if (activeTopicId === null) {
      returnScrollYRef.current = window.scrollY;
    }
    setActiveTopicId(topicId);
  };

  const closeTopic = () => {
    flushPendingReadingProgressPushes();
    setActiveTopicId(null);
    window.dispatchEvent(new Event('gelengi:topic-updated'));
  };

  const selectTab = (next: NavTab) => {
    returnScrollYRef.current = null;
    setActiveTopicId(null);
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useLayoutEffect(() => {
    if (activeTopicId !== null) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (returnScrollYRef.current === null) return;

    const targetY = returnScrollYRef.current;
    returnScrollYRef.current = null;

    let cancelled = false;
    let rafId: number | null = null;
    let timerId: number | null = null;

    const cancel = () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };

    const restoreIfNeeded = () => {
      if (cancelled) return;
      if (Math.abs(window.scrollY - targetY) > 4) {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      }
    };

    window.addEventListener('wheel', cancel, { passive: true, once: true });
    window.addEventListener('touchstart', cancel, { passive: true, once: true });
    window.addEventListener('pointerdown', cancel, { passive: true, once: true });

    window.scrollTo({ top: targetY, behavior: 'auto' });
    rafId = window.requestAnimationFrame(() => {
      restoreIfNeeded();
      timerId = window.setTimeout(restoreIfNeeded, 60);
    });

    return () => {
      cancel();
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('pointerdown', cancel);
    };
  }, [activeTopicId]);

  const backLabel = (() => {
    switch (tab) {
      case 'syllabus':
        return 'Ders Programına Dön';
      case 'dashboard':
        return 'Ana Sayfaya Dön';
      case 'highyield':
        return 'High-Yield Listesine Dön';
      case 'flashcards':
        return 'Flashcardlara Dön';
      case 'oral':
        return 'Sözlü Simülatörüne Dön';
      default:
        return 'Önceki Sayfaya Dön';
    }
  })();

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Ana Sayfa', icon: Home },
    { id: 'syllabus', label: 'Ders Programı', icon: BookOpen },
    { id: 'flashcards', label: 'Flashcard', icon: BrainCircuit },
    ...(isStaj ? [{ id: 'oral' as NavTab, label: 'Sözlü', icon: Mic }] : []),
    { id: 'highyield', label: 'High-Yield', icon: Flame },
    { id: 'harvest', label: 'Soru Toplama', icon: ClipboardList },
    { id: 'features', label: 'Talepler', icon: Lightbulb },
    { id: 'moderation', label: 'Moderasyon', icon: Shield },
    ...(user?.isAdmin ? [{ id: 'admin' as NavTab, label: 'Admin', icon: ShieldAlert }] : []),
  ];

  if (authChecked && ((maintenanceAdminOnly && !user?.isAdmin) || ((testMode || anonDisabled) && !user))) {
    const isAdminGate = maintenanceAdminOnly;
    const allowGateRegister = !isAdminGate && !testMode && anonDisabled;
    const isRegMode = allowGateRegister && gateMode === 'register';
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-clinic-bg px-4 py-8 text-stone-900 dark:bg-clinic-darkBg dark:text-stone-100">
        <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-4 flex items-center gap-3">
            <img src="/logo.svg" alt="Gelengi" className="h-9 w-9" />
            <div>
              <h1 className="text-lg font-bold tracking-tight text-clinic-teal dark:text-emerald-400">
                {isAdminGate
                  ? 'Gelengi — Yalnızca Yönetici Erişimi'
                  : testMode
                    ? 'Gelengi — Test Modu'
                    : 'Gelengi — Üye Girişi'}
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {isAdminGate
                  ? 'Site şu anda yalnızca yönetici hesaplarına açıktır.'
                  : testMode
                    ? 'Anonim erişim kapalıdır; yalnızca kayıtlı hesaplar giriş yapabilir.'
                    : 'Anonim erişim kapalıdır; devam etmek için giriş yapın veya kayıt olun.'}
              </p>
            </div>
          </div>

          {allowGateRegister && (
            <div className="mb-4 flex rounded-xl bg-stone-100 p-1 dark:bg-stone-800">
              <button
                type="button"
                onClick={() => {
                  setGateMode('login');
                  setGateError('');
                }}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
                  gateMode === 'login'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Giriş Yap
              </button>
              <button
                type="button"
                onClick={() => {
                  setGateMode('register');
                  setGateError('');
                }}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
                  gateMode === 'register'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-900 dark:text-stone-100'
                    : 'text-stone-600 dark:text-stone-400'
                }`}
              >
                Kayıt Ol
              </button>
            </div>
          )}

          {isAdminGate && user && !user.isAdmin ? (
            <div className="space-y-3">
              <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                Giriş yaptığınız <strong>{user.username}</strong> hesabı yönetici yetkisine sahip değil. Yönetici hesabıyla devam etmek için çıkış yapın.
              </p>
              <button
                type="button"
                onClick={logout}
                className="w-full rounded-xl bg-stone-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-900 dark:bg-stone-700 dark:hover:bg-stone-600"
              >
                Çıkış Yap
              </button>
            </div>
          ) : (
            <form onSubmit={submitGateAuth} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
                Kullanıcı Adı
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                value={gateUser}
                onChange={(e) => setGateUser(e.target.value)}
                placeholder="kullanici_adi"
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
                value={gatePass}
                onChange={(e) => setGatePass(e.target.value)}
                placeholder="Şifreniz"
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
              />
            </div>

            {isRegMode && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700 dark:text-stone-300">
                    Dönem / Staj Seçimi
                  </label>
                  <select
                    required
                    value={gateTermId}
                    onChange={(e) => setGateTermId(e.target.value ? Number(e.target.value) : '')}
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
                      value={gatePasscode}
                      onChange={(e) => setGatePasscode(e.target.value)}
                      placeholder="Sınıfta paylaşılan kodu girin"
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
                    />
                  </div>
                )}

                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5 text-[11px] leading-relaxed text-stone-700 dark:border-stone-700 dark:bg-stone-900/60 dark:text-stone-300">
                  <input
                    type="checkbox"
                    required
                    checked={gateKvkk}
                    onChange={(e) => setGateKvkk(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-clinic-teal"
                  />
                  <span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setLegalTab('kvkk');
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

            {gateError && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {gateError}
              </p>
            )}

            <button
              type="submit"
              disabled={gateBusy}
              className="w-full rounded-xl bg-clinic-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {gateBusy ? 'İşleniyor...' : isRegMode ? 'Kayıt Ol' : 'Giriş Yap'}
            </button>
            </form>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-3 text-[11px] text-stone-500 dark:border-stone-800 dark:text-stone-400">
            <button
              type="button"
              onClick={() => setLegalTab('kvkk')}
              className="font-semibold text-clinic-teal hover:underline"
            >
              KVKK Aydınlatma Metni
            </button>
            <button
              type="button"
              onClick={() => setLegalTab('disclaimer')}
              className="font-semibold text-clinic-amber hover:underline"
            >
              Sorumluluk Reddi
            </button>
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="font-semibold text-rose-600 hover:underline dark:text-rose-400"
            >
              İçerik Bildir (Uyar-Kaldır)
            </button>
          </div>
        </div>

        <LegalNoticeModal
          open={legalTab !== null}
          onClose={() => setLegalTab(null)}
          initialTab={legalTab || 'kvkk'}
        />

        <ContentReportModal open={reportOpen} onClose={() => setReportOpen(false)} />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-clinic-bg text-stone-900 dark:bg-clinic-darkBg dark:text-stone-100">
      {/* Üst Çubuk */}
      <header className="safe-top sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur dark:border-stone-800 dark:bg-black/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2.5">
          <button
            type="button"
            onClick={() => selectTab('dashboard')}
            className="flex items-center gap-2.5 text-left"
          >
            <img src="/logo.svg" alt="Gelengi" className="h-9 w-9 rounded-xl" />
            <div>
              <span className="block text-base font-extrabold tracking-tight text-clinic-teal dark:text-emerald-400">
                Gelengi
              </span>
              <span className="block text-[11px] text-stone-500">Tıp Çalışma Platformu</span>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="Hızlı Arama (Ctrl+K)"
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            >
              <Search className="h-3.5 w-3.5 text-clinic-teal" />
              <span className="hidden md:inline">Ara</span>
            </button>

            <button
              type="button"
              onClick={() => setClinicalOpen(true)}
              title="Klinik Cep Referansı & Hesaplayıcılar"
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            >
              <Stethoscope className="h-3.5 w-3.5 text-clinic-amber" />
              <span className="hidden xl:inline">Klinik Araçlar</span>
            </button>

            <PomodoroWidget user={user} />

            <button
              type="button"
              onClick={() => {
                setWelcomeFocus('install');
                setWelcomeOpen(true);
              }}
              title="Uygulamayı ana ekrana ekleme adımları"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            >
              <Smartphone className="h-3.5 w-3.5 text-clinic-teal" />
              <span className="hidden sm:inline">Ana Ekrana Ekle</span>
            </button>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Tema değiştir"
              className="rounded-xl border border-stone-200 p-2 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-800"
            >
              {dark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-stone-600" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAccountOpen(true)}
                  className="inline-block max-w-[96px] truncate rounded-xl bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-clinic-teal hover:bg-emerald-100 sm:max-w-none sm:px-3 dark:bg-emerald-950/60 dark:text-emerald-300"
                  title="Hesap ve Dönem / Staj Ayarları"
                >
                  {user.username}
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-3 py-1.5 text-xs font-semibold hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Çıkış
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <LogIn className="h-3.5 w-3.5" />
                Giriş / Hesap
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 pb-24 pt-5 lg:pb-8">
        {/* Masaüstü Yan Menü */}
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav className="sticky top-20 space-y-1 rounded-2xl border border-stone-200 bg-white p-2 dark:border-stone-800 dark:bg-clinic-darkSurface">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-clinic-teal text-white'
                      : 'text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setClinicalOpen(true)}
              className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-stone-200 px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <Stethoscope className="h-4 w-4 text-clinic-amber" />
              Klinik Hesaplayıcılar
            </button>
          </nav>
        </aside>

        {/* Ana İçerik */}
        <main className="min-w-0 flex-1">
          <InstallPrompt />
          <QrReminderBar activeTerm={activeTerm} user={user} />

          <div className={activeTopicId !== null ? 'hidden' : undefined}>
            {tab === 'dashboard' && (
              <DashboardPage
                user={user}
                activeTerm={activeTerm}
                onNavigate={selectTab}
                onOpenTopic={openTopic}
                onChangeTerm={() => setAccountOpen(true)}
              />
            )}
            {tab === 'syllabus' && (
              <SyllabusPage user={user} activeTerm={activeTerm} onOpenTopic={openTopic} />
            )}
            {tab === 'flashcards' && (
              <FlashcardsPage user={user} activeTerm={activeTerm} onOpenTopic={openTopic} />
            )}
            {tab === 'oral' && (
              <OralSimulatorPage user={user} activeTerm={activeTerm} onOpenTopic={openTopic} />
            )}
            {tab === 'highyield' && <HighYieldPage activeTerm={activeTerm} onOpenTopic={openTopic} />}
            {tab === 'harvest' && <HarvestPage user={user} activeTerm={activeTerm} />}
            {tab === 'features' && <FeaturesPage user={user} />}
            {tab === 'moderation' && <ModerationPage user={user} activeTerm={activeTerm} />}
            {tab === 'admin' && user?.isAdmin && (
              <AdminPage user={user} onTermsChanged={() => loadTerms().catch(() => undefined)} />
            )}
          </div>
          {activeTopicId !== null && (
            <TopicDetailPage
              topicId={activeTopicId}
              user={user}
              backLabel={backLabel}
              audioUploadHidden={audioUploadHidden}
              onBack={closeTopic}
            />
          )}

          <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-4 text-[11px] text-stone-500 dark:border-stone-800 dark:text-stone-400">
            <span>
              Gelengi gönüllü öğrenci çalışma platformudur; içerikler tıbbi tavsiye niteliğinde değildir ve yüklenen metinlerin sorumluluğu yükleyen kullanıcıya aittir.
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setLegalTab('kvkk')}
                className="font-semibold text-clinic-teal hover:underline"
              >
                KVKK Aydınlatma Metni
              </button>
              <button
                type="button"
                onClick={() => setLegalTab('disclaimer')}
                className="font-semibold text-clinic-amber hover:underline"
              >
                Sorumluluk Reddi
              </button>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                İçerik Bildir (Uyar-Kaldır)
              </button>
            </div>
          </footer>
        </main>
      </div>

      {/* Mobil Alt Navigasyon */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-stone-200 bg-white px-2 py-1.5 lg:hidden dark:border-stone-800 dark:bg-black">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectTab(item.id)}
              className={`flex min-w-[68px] flex-1 flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold ${
                active ? 'text-clinic-teal dark:text-emerald-400' : 'text-stone-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => {
          setUser(u);
          setActiveTopicId(null);
          loadTerms().catch(() => undefined);
        }}
      />

      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        user={user}
        terms={terms}
        activeTermId={activeTermId}
        onSelectTerm={handleSelectTerm}
        onOpenAuth={() => setAuthOpen(true)}
        onAccountDeleted={() => {
          setReadingSyncUserId(null);
          clearReadingProgressCache();
          setStoredToken(null);
          setUser(null);
          returnScrollYRef.current = null;
          setActiveTopicId(null);
          checkRegistrationStatus().catch(() => undefined);
        }}
      />

      <WelcomeModal
        open={welcomeOpen}
        onClose={() => setWelcomeOpen(false)}
        user={user}
        terms={terms}
        activeTermId={activeTermId}
        onSelectTerm={handleSelectTerm}
        onAuthenticated={(u) => {
          setUser(u);
          setActiveTopicId(null);
          loadTerms().catch(() => undefined);
        }}
        deferredPrompt={deferredInstallPrompt}
        onInstallAccepted={() => setDeferredInstallPrompt(null)}
        initialFocus={welcomeFocus}
      />

      <LegalNoticeModal
        open={legalTab !== null}
        onClose={() => setLegalTab(null)}
        initialTab={legalTab || 'kvkk'}
      />

      <ContentReportModal open={reportOpen} onClose={() => setReportOpen(false)} />

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        activeTermId={activeTermId}
        onOpenTopic={openTopic}
        onNavigate={selectTab}
      />

      <ClinicalToolsModal open={clinicalOpen} onClose={() => setClinicalOpen(false)} />
    </div>
  );
}
export default App;
