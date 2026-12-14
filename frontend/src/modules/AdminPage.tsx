import React, { useEffect, useState } from 'react';
import { BookPlus, Layers, Plus, ShieldAlert, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../api';
import { CsvImportPanel } from '../components/CsvImportPanel';
import type { Course, Deck, Term, User } from '../types';

interface Props {
  user: User;
  onTermsChanged: () => void;
}

interface AdminOverview {
  users: number;
  terms: number;
  courses: number;
  topics: number;
  flashcards: number;
  pending_proposals: number;
  audio_recordings: number;
  open_reports?: number;
}

interface AdminReportRow {
  id: number;
  category: 'telif' | 'kvkk' | 'yanlis_bilgi' | 'uygunsuz' | 'diger';
  target_ref: string;
  reason: string;
  contact_note: string;
  reporter_username: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  admin_note: string;
  created_at: string;
  resolved_at: string;
}

interface AdminUserRow {
  id: number;
  username: string;
  selected_term_id: number | null;
  selected_term_name: string | null;
  is_active: number;
  created_at: string;
  isAdmin: boolean;
  roles: Array<{ role: string; term_name: string | null }>;
}

type AdminTab = 'overview' | 'terms' | 'curriculum' | 'csv' | 'decks' | 'users' | 'reports';

export const AdminPage: React.FC<Props> = ({ user, onTermsChanged }) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [terms, setTerms] = useState<Term[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [msg, setMsg] = useState('');

  // Formlar
  const [termCode, setTermCode] = useState('');
  const [termName, setTermName] = useState('');
  const [termKind, setTermKind] = useState<'donem' | 'staj'>('staj');

  const [courseTermId, setCourseTermId] = useState<number>(1);
  const [courseName, setCourseName] = useState('');
  const [courseColor, setCourseColor] = useState('#0F6B5E');

  const [topicCourseId, setTopicCourseId] = useState<number>(1);
  const [topicWeek, setTopicWeek] = useState(1);
  const [topicTitle, setTopicTitle] = useState('');
  const [topicSummary, setTopicSummary] = useState('');
  const [topicSuperSummary, setTopicSuperSummary] = useState('');
  const [topicHighYield, setTopicHighYield] = useState(true);

  const [deckTermId, setDeckTermId] = useState<number>(1);
  const [deckName, setDeckName] = useState('');
  const [deckDesc, setDeckDesc] = useState('');

  const [inviteOnly, setInviteOnly] = useState(false);
  const [anonDisabled, setAnonDisabled] = useState(false);
  const [audioHidden, setAudioHidden] = useState(false);
  const [maintenanceAdminOnly, setMaintenanceAdminOnly] = useState(false);
  const [savedPasscode, setSavedPasscode] = useState('');
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newUserTermId, setNewUserTermId] = useState<number>(1);
  const [newUserIsAdmin, setNewUserIsAdmin] = useState(false);

  const loadAll = async () => {
    const [ov, tRes, uRes, dRes, sRes, rRes] = await Promise.all([
      apiFetch<{ counts: AdminOverview }>('/api/admin/overview'),
      apiFetch<{ terms: Term[] }>('/api/curriculum/terms'),
      apiFetch<{ users: AdminUserRow[] }>('/api/admin/users'),
      apiFetch<{ decks: Deck[] }>('/api/flashcards/decks'),
      apiFetch<{
        test_mode_invite_only: boolean;
        anon_access_disabled?: boolean;
        audio_upload_hidden?: boolean;
        maintenance_admin_only?: boolean;
        registration_passcode?: string;
      }>('/api/admin/settings'),
      apiFetch<{ reports: AdminReportRow[] }>('/api/admin/reports'),
    ]);
    setOverview(ov.counts);
    setTerms(tRes.terms);
    setUsers(uRes.users);
    setDecks(dRes.decks);
    setReports(rRes.reports || []);
    setInviteOnly(Boolean(sRes.test_mode_invite_only));
    setAnonDisabled(Boolean(sRes.anon_access_disabled));
    setAudioHidden(Boolean(sRes.audio_upload_hidden));
    setMaintenanceAdminOnly(Boolean(sRes.maintenance_admin_only));
    setSavedPasscode(sRes.registration_passcode || '');
    setPasscodeDraft(sRes.registration_passcode || '');

    if (tRes.terms.length > 0) {
      const firstId = tRes.terms[0].id;
      setCourseTermId((prev) => (tRes.terms.some((t) => t.id === prev) ? prev : firstId));
      setDeckTermId((prev) => (tRes.terms.some((t) => t.id === prev) ? prev : firstId));
      setNewUserTermId((prev) => (tRes.terms.some((t) => t.id === prev) ? prev : firstId));
      const allCourses: Course[] = [];
      for (const t of tRes.terms) {
        const s = await apiFetch<{ courses: Course[] }>(`/api/curriculum/terms/${t.id}/syllabus`);
        allCourses.push(...s.courses);
      }
      setCourses(allCourses);
      if (allCourses.length > 0) {
        setTopicCourseId((prev) => (allCourses.some((c) => c.id === prev) ? prev : allCourses[0].id));
      }
    }
  };

  useEffect(() => {
    loadAll().catch(() => undefined);
  }, []);

  const createTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      await apiFetch('/api/admin/terms', {
        method: 'POST',
        body: JSON.stringify({
          code: termCode,
          name: termName,
          kind: termKind,
          sort_order: terms.length + 1,
        }),
      });
      setTermCode('');
      setTermName('');
      setMsg('Dönem/staj eklendi.');
      await loadAll();
      onTermsChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Eklenemedi.');
    }
  };

  const deleteTerm = async (id: number) => {
    setMsg('');
    await apiFetch(`/api/admin/terms/${id}`, { method: 'DELETE' });
    setMsg('Dönem/staj silindi.');
    await loadAll();
    onTermsChanged();
  };

  const createCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    await apiFetch('/api/admin/courses', {
      method: 'POST',
      body: JSON.stringify({ term_id: courseTermId, name: courseName, color: courseColor }),
    });
    setCourseName('');
    setMsg('Ders eklendi.');
    await loadAll();
  };

  const createTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    await apiFetch('/api/admin/topics', {
      method: 'POST',
      body: JSON.stringify({
        course_id: topicCourseId,
        week_number: topicWeek,
        title: topicTitle,
        summary: topicSummary,
        super_summary: topicSuperSummary,
        is_high_yield: topicHighYield,
      }),
    });
    setTopicTitle('');
    setTopicSummary('');
    setTopicSuperSummary('');
    setMsg('Konu eklendi.');
    await loadAll();
  };

  const createDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    await apiFetch('/api/admin/decks', {
      method: 'POST',
      body: JSON.stringify({ term_id: deckTermId, name: deckName, description: deckDesc }),
    });
    setDeckName('');
    setDeckDesc('');
    setMsg('Deste eklendi.');
    await loadAll();
  };

  const deleteDeck = async (id: number) => {
    await apiFetch(`/api/admin/decks/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const toggleAdmin = async (u: AdminUserRow) => {
    setMsg('');
    try {
      await apiFetch(`/api/admin/users/${u.id}/admin`, {
        method: 'PATCH',
        body: JSON.stringify({ is_admin: !u.isAdmin }),
      });
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'İşlem başarısız.');
    }
  };

  const deleteUser = async (id: number) => {
    setMsg('');
    try {
      await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Silinemedi.');
    }
  };

  const toggleInviteOnly = async () => {
    setMsg('');
    try {
      const next = !inviteOnly;
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ test_mode_invite_only: next }),
      });
      setInviteOnly(next);
      window.dispatchEvent(new Event('gelengi:settings-updated'));
      setMsg(next ? 'Test modu açıldı: dışarıdan yeni kayıt kapatıldı.' : 'Test modu kapatıldı: herkese açık kayıt açıldı.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ayar güncellenemedi.');
    }
  };

  const toggleAnonDisabled = async () => {
    setMsg('');
    try {
      const next = !anonDisabled;
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ anon_access_disabled: next }),
      });
      setAnonDisabled(next);
      window.dispatchEvent(new Event('gelengi:settings-updated'));
      setMsg(
        next
          ? 'Anonim mod kapatıldı: ziyaretçiler giriş yapmadan veya kayıt olmadan içerik göremez.'
          : 'Anonim mod açıldı: ziyaretçiler giriş yapmadan da uygulamayı kullanabilir.'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ayar güncellenemedi.');
    }
  };

  const toggleAudioHidden = async () => {
    setMsg('');
    try {
      const next = !audioHidden;
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ audio_upload_hidden: next }),
      });
      setAudioHidden(next);
      window.dispatchEvent(new Event('gelengi:settings-updated'));
      setMsg(
        next
          ? 'Ses kaydı yükleme sekmesi tüm konularda tamamen gizlendi.'
          : 'Ses kaydı yükleme sekmesi tekrar görünür yapıldı.'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ayar güncellenemedi.');
    }
  };

  const toggleMaintenanceAdminOnly = async () => {
    setMsg('');
    try {
      const next = !maintenanceAdminOnly;
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ maintenance_admin_only: next }),
      });
      setMaintenanceAdminOnly(next);
      window.dispatchEvent(new Event('gelengi:settings-updated'));
      setMsg(
        next
          ? 'Site admin dışındaki tüm kullanıcılara kapatıldı.'
          : 'Site erişimi tekrar tüm kullanıcılara açıldı.'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Ayar güncellenemedi.');
    }
  };

  const savePasscodeSetting = async (nextCode: string) => {
    setMsg('');
    try {
      const res = await apiFetch<{ registration_passcode?: string }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ registration_passcode: nextCode.trim() }),
      });
      const stored = res.registration_passcode || '';
      setSavedPasscode(stored);
      setPasscodeDraft(stored);
      window.dispatchEvent(new Event('gelengi:settings-updated'));
      setMsg(
        stored
          ? 'Sınıf / kayıt davet kodu güncellendi. Yeni kayıtlar bu kodu girmek zorunda.'
          : 'Sınıf / kayıt davet kodu kaldırıldı; açık kayıt aktif.'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Davet kodu kaydedilemedi.');
    }
  };

  const createUserByAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          password: newPassword,
          selected_term_id: newUserTermId,
          is_admin: newUserIsAdmin,
        }),
      });
      setNewUsername('');
      setNewPassword('');
      setNewUserIsAdmin(false);
      setMsg('Yeni hesap oluşturuldu.');
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Hesap oluşturulamadı.');
    }
  };

  const toggleUserActive = async (u: AdminUserRow) => {
    setMsg('');
    try {
      await apiFetch(`/api/admin/users/${u.id}/active`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: u.is_active === 0 }),
      });
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Durum güncellenemedi.');
    }
  };

  const updateReportStatus = async (id: number, status: 'open' | 'resolved' | 'dismissed') => {
    setMsg('');
    try {
      await apiFetch(`/api/admin/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
      setMsg('İçerik bildirimi güncellendi.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Bildirim güncellenemedi.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <ShieldAlert className="h-5 w-5 text-clinic-amber" />
          Admin Yönetim Paneli
        </h1>
        <p className="text-xs text-stone-600 dark:text-stone-400">
          Dönem/stajları, dersleri, konuları, flashcard destelerini ve kullanıcı yetkilerini buradan yönetebilirsin.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['overview', 'Genel Bakış'],
            ['terms', 'Dönem / Stajlar'],
            ['curriculum', 'Ders & Konu Ekle'],
            ['csv', 'CSV İçe Aktar'],
            ['decks', 'Desteler'],
            ['users', 'Kullanıcılar'],
            ['reports', `Bildirimler${overview?.open_reports ? ` (${overview.open_reports})` : ''}`],
          ] as Array<[AdminTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
              tab === id
                ? 'bg-clinic-teal text-white'
                : 'border border-stone-200 bg-white dark:border-stone-700 dark:bg-clinic-darkSurface'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {msg}
        </div>
      )}

      {tab === 'overview' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Kullanıcı', overview.users],
              ['Dönem / Staj', overview.terms],
              ['Ders', overview.courses],
              ['Konu', overview.topics],
              ['Flashcard', overview.flashcards],
              ['Bekleyen Talep', overview.pending_proposals],
              ['Ses Kaydı', overview.audio_recordings],
              ['Açık Bildirim', overview.open_reports ?? 0],
            ].map(([label, val]) => (
              <div
                key={label}
                className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface"
              >
                <div className="text-2xl font-bold text-clinic-teal">{val}</div>
                <div className="text-xs text-stone-500">{label}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Anonim Modu Kapat (Giriş Zorunlu)
              </div>
              <div className="text-stone-500">
                Açıldığında anonim gezinme kapanır; kullanıcılar giriş yaparak veya (varsa davet koduyla) kayıt olarak erişebilir.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleAnonDisabled}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                anonDisabled ? 'bg-clinic-amber hover:bg-amber-700' : 'bg-stone-600 hover:bg-stone-700'
              }`}
            >
              {anonDisabled ? 'Anonim Mod Kapalı (Aç)' : 'Anonim Mod Açık (Kapat)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Ses Kaydı Yükleme Bölümü
              </div>
              <div className="text-stone-500">
                Gizlendiğinde konu detayındaki &ldquo;Ses Kayıtları&rdquo; sekmesi ve yükleme alanı kullanıcılara hiç gösterilmez.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleAudioHidden}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                audioHidden ? 'bg-rose-600 hover:bg-rose-700' : 'bg-clinic-teal hover:bg-emerald-800'
              }`}
            >
              {audioHidden ? 'Ses Kaydı Gizli (Göster)' : 'Ses Kaydı Görünür (Gizle)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Siteyi Admin Dışında Herkese Kapat
              </div>
              <div className="text-stone-500">
                Açıldığında giriş yapmış normal öğrenciler ve anonim ziyaretçiler dahil herkes kilit ekranı görür; yalnız admin erişebilir.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleMaintenanceAdminOnly}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                maintenanceAdminOnly ? 'bg-rose-600 hover:bg-rose-700' : 'bg-stone-600 hover:bg-stone-700'
              }`}
            >
              {maintenanceAdminOnly ? 'Site Kilitli (Herkese Aç)' : 'Site Açık (Admin Harici Kapat)'}
            </button>
          </div>

          <div className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-stone-900 dark:text-stone-100">
                  Sınıf / Kayıt Davet Kodu
                </div>
                <div className="text-stone-500">
                  Belirlendiğinde yeni kayıt olan her kullanıcı bu kodu doğru girmek zorundadır (boş bırakılırsa kod sorulmaz).
                </div>
              </div>
              <span
                className={`rounded-lg px-2 py-0.5 font-semibold ${
                  savedPasscode
                    ? 'bg-emerald-100 text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-stone-100 text-stone-500 dark:bg-stone-800 dark:text-stone-400'
                }`}
              >
                {savedPasscode ? 'Kod Aktif' : 'Kod Yok'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                maxLength={128}
                value={passcodeDraft}
                onChange={(e) => setPasscodeDraft(e.target.value)}
                placeholder="Örn. sinif-kodu-2026"
                className="min-w-[200px] flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              />
              <button
                type="button"
                onClick={() => savePasscodeSetting(passcodeDraft)}
                className="rounded-xl bg-clinic-teal px-4 py-2 font-bold text-white hover:bg-emerald-800"
              >
                Kaydet
              </button>
              {savedPasscode && (
                <button
                  type="button"
                  onClick={() => savePasscodeSetting('')}
                  className="rounded-xl border border-stone-300 px-3 py-2 font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  Kodu Kaldır
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'terms' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form
            onSubmit={createTerm}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <Plus className="h-4 w-4 text-clinic-teal" /> Yeni Dönem / Staj
            </h2>
            <input
              required
              value={termCode}
              onChange={(e) => setTermCode(e.target.value)}
              placeholder="Kod (ör. D5-KBB)"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              required
              value={termName}
              onChange={(e) => setTermName(e.target.value)}
              placeholder="Ad (ör. Dönem 5 — KBB Stajı)"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <select
              value={termKind}
              onChange={(e) => setTermKind(e.target.value as 'donem' | 'staj')}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              <option value="staj">Staj (Sözlü bölümü açık)</option>
              <option value="donem">Dönem / Kurul (Sözlü kapalı)</option>
            </select>
            <button type="submit" className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white">
              Oluştur
            </button>
          </form>

          <div className="space-y-2 lg:col-span-2">
            {terms.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface"
              >
                <div>
                  <span className="font-bold">{t.name}</span>
                  <span className="ml-2 rounded bg-stone-100 px-2 py-0.5 dark:bg-stone-800">{t.code}</span>
                  <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                    {t.kind === 'staj' ? 'Staj' : 'Dönem'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteTerm(t.id)}
                  className="rounded p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'curriculum' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <form
            onSubmit={createCourse}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <BookPlus className="h-4 w-4 text-clinic-teal" /> Yeni Ders Ekle
            </h2>
            <select
              value={courseTermId}
              onChange={(e) => setCourseTermId(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input
              required
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              placeholder="Ders adı (ör. Göğüs Cerrahisi)"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <div className="flex items-center gap-2 text-xs">
              <span>Renk:</span>
              <input type="color" value={courseColor} onChange={(e) => setCourseColor(e.target.value)} />
            </div>
            <button type="submit" className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white">
              Dersi Kaydet
            </button>
          </form>

          <form
            onSubmit={createTopic}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="text-sm font-bold">Yeni Ders Programı Konusu Ekle</h2>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={topicCourseId}
                onChange={(e) => setTopicCourseId(Number(e.target.value))}
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={topicWeek}
                onChange={(e) => setTopicWeek(Number(e.target.value))}
                placeholder="Hafta"
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              />
            </div>
            <input
              required
              value={topicTitle}
              onChange={(e) => setTopicTitle(e.target.value)}
              placeholder="Konu başlığı"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <textarea
              rows={3}
              value={topicSummary}
              onChange={(e) => setTopicSummary(e.target.value)}
              placeholder="Konu özeti..."
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <textarea
              rows={2}
              value={topicSuperSummary}
              onChange={(e) => setTopicSuperSummary(e.target.value)}
              placeholder="Süper özet..."
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={topicHighYield}
                onChange={(e) => setTopicHighYield(e.target.checked)}
              />
              High-Yield olarak işaretle
            </label>
            <button type="submit" className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white">
              Konuyu Kaydet
            </button>
          </form>
        </div>
      )}

      {tab === 'csv' && terms.length > 0 && (
        <CsvImportPanel
          terms={terms}
          defaultTermId={terms[0].id}
          allowTermSwitch
          onImported={() => {
            loadAll().catch(() => undefined);
          }}
        />
      )}

      {tab === 'decks' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form
            onSubmit={createDeck}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <Layers className="h-4 w-4 text-clinic-teal" /> Yeni Deste Oluştur
            </h2>
            <select
              value={deckTermId}
              onChange={(e) => setDeckTermId(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input
              required
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              placeholder="Deste adı"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              value={deckDesc}
              onChange={(e) => setDeckDesc(e.target.value)}
              placeholder="Açıklama"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <button type="submit" className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white">
              Deste Ekle
            </button>
          </form>

          <div className="space-y-2 lg:col-span-2">
            {decks.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface"
              >
                <div>
                  <span className="font-bold">{d.name}</span>
                  <span className="ml-2 text-stone-500">
                    ({d.term_name} — {d.total_cards} kart)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteDeck(d.id)}
                  className="rounded p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Test Modu (Yalnızca Admin Hesap Açabilir)
              </div>
              <div className="text-stone-500">
                Açıkken giriş ekranında yeni kayıt kapalı olur; yeni hesapları sadece aşağıdan admin ekler.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleInviteOnly}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                inviteOnly ? 'bg-clinic-amber hover:bg-amber-700' : 'bg-stone-600 hover:bg-stone-700'
              }`}
            >
              {inviteOnly ? 'Test Modu Açık (Kapat)' : 'Test Modu Kapalı (Aç)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Anonim Modu Kapat (Giriş Zorunlu)
              </div>
              <div className="text-stone-500">
                Açıldığında anonim gezinme kapanır; kullanıcılar giriş yaparak veya (varsa davet koduyla) kayıt olarak erişebilir.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleAnonDisabled}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                anonDisabled ? 'bg-clinic-amber hover:bg-amber-700' : 'bg-stone-600 hover:bg-stone-700'
              }`}
            >
              {anonDisabled ? 'Anonim Mod Kapalı (Aç)' : 'Anonim Mod Açık (Kapat)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Ses Kaydı Yükleme Bölümü
              </div>
              <div className="text-stone-500">
                Gizlendiğinde konu detayındaki &ldquo;Ses Kayıtları&rdquo; sekmesi ve yükleme formu tamamen gizlenir.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleAudioHidden}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                audioHidden ? 'bg-rose-600 hover:bg-rose-700' : 'bg-clinic-teal hover:bg-emerald-800'
              }`}
            >
              {audioHidden ? 'Ses Kaydı Gizli (Göster)' : 'Ses Kaydı Görünür (Gizle)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div>
              <div className="font-bold text-stone-900 dark:text-stone-100">
                Siteyi Admin Dışında Herkese Kapat
              </div>
              <div className="text-stone-500">
                Açıldığında normal kullanıcılar ve anonim ziyaretçiler siteye erişemez; yalnız admin girişi çalışır.
              </div>
            </div>
            <button
              type="button"
              onClick={toggleMaintenanceAdminOnly}
              className={`rounded-xl px-4 py-2 font-bold text-white ${
                maintenanceAdminOnly ? 'bg-rose-600 hover:bg-rose-700' : 'bg-stone-600 hover:bg-stone-700'
              }`}
            >
              {maintenanceAdminOnly ? 'Site Kilitli (Herkese Aç)' : 'Site Açık (Admin Harici Kapat)'}
            </button>
          </div>

          <div className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-stone-900 dark:text-stone-100">
                  Sınıf / Kayıt Davet Kodu
                </div>
                <div className="text-stone-500">
                  Belirlendiğinde kayıt ekranında bu kod zorunlu olur.
                </div>
              </div>
              <span
                className={`rounded-lg px-2 py-0.5 font-semibold ${
                  savedPasscode
                    ? 'bg-emerald-100 text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-stone-100 text-stone-500 dark:bg-stone-800 dark:text-stone-400'
                }`}
              >
                {savedPasscode ? 'Kod Aktif' : 'Kod Yok'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                maxLength={128}
                value={passcodeDraft}
                onChange={(e) => setPasscodeDraft(e.target.value)}
                placeholder="Örn. sinif-kodu-2026"
                className="min-w-[200px] flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              />
              <button
                type="button"
                onClick={() => savePasscodeSetting(passcodeDraft)}
                className="rounded-xl bg-clinic-teal px-4 py-2 font-bold text-white hover:bg-emerald-800"
              >
                Kaydet
              </button>
              {savedPasscode && (
                <button
                  type="button"
                  onClick={() => savePasscodeSetting('')}
                  className="rounded-xl border border-stone-300 px-3 py-2 font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  Kodu Kaldır
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={createUserByAdmin}
            className="rounded-2xl border border-stone-200 bg-white p-5 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-bold">
              <Plus className="h-4 w-4 text-clinic-teal" /> Yeni Kullanıcı / Yönetici Oluştur
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <input
                required
                minLength={3}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Kullanıcı adı"
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
              />
              <input
                required
                minLength={6}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Parola (min 6)"
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
              />
              <select
                value={newUserTermId}
                onChange={(e) => setNewUserTermId(Number(e.target.value))}
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
              >
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-xl bg-clinic-teal px-4 py-2 font-semibold text-white hover:bg-emerald-800"
              >
                Hesap Ekle
              </button>
            </div>
            <label className="mt-2.5 inline-flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={newUserIsAdmin}
                onChange={(e) => setNewUserIsAdmin(e.target.checked)}
                className="accent-clinic-teal"
              />
              <span>Yönetici (Admin) yetkisi ver</span>
            </label>
          </form>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
            <h2 className="mb-1 flex items-center gap-1.5 text-sm font-bold">
              <Users className="h-4 w-4 text-clinic-teal" /> Kayıtlı Kullanıcılar ({users.length})
            </h2>
            <p className="mb-3 text-[11px] text-stone-500">
              Güvenlik gereği açık olan kendi hesabını silemezsin. Örneğin <code>demo_admin</code> hesabını kaldırmak için yukarıdan kendi admin hesabını oluşturup onunla giriş yap, ardından eski hesabı sil veya devre dışı bırak.
            </p>
            <div className="space-y-2">
              {users.map((u) => (
                <div
                  key={u.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    u.is_active === 0
                      ? 'border-rose-200 bg-rose-50/40 opacity-75 dark:border-rose-900 dark:bg-rose-950/20'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}
                >
                  <div>
                    <span className="font-bold">{u.username}</span>
                    <span className="ml-2 text-stone-500">
                      {u.selected_term_name || 'Dönem/staj seçilmemiş'}
                    </span>
                    {u.isAdmin && (
                      <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                        Admin
                      </span>
                    )}
                    {u.is_active === 0 && (
                      <span className="ml-2 rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-800">
                        Devre Dışı
                      </span>
                    )}
                  </div>

                  {u.id !== user.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleUserActive(u)}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 font-semibold hover:bg-stone-50 dark:border-stone-700"
                      >
                        {u.is_active === 0 ? 'Aktifleştir' : 'Devre Dışı Bırak'}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAdmin(u)}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 font-semibold hover:bg-stone-50 dark:border-stone-700"
                      >
                        {u.isAdmin ? 'Adminliği Kaldır' : 'Admin Yap'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteUser(u.id)}
                        title="Kullanıcıyı sil"
                        className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] font-semibold text-clinic-teal">Aktif Oturumun</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="space-y-3">
          {reports.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-6 text-xs text-stone-500 dark:border-stone-800 dark:bg-clinic-darkSurface">
              Henüz gönderilmiş uyar-kaldır veya içerik bildirimi bulunmuyor.
            </div>
          ) : (
            reports.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-stone-800 dark:text-stone-100">#{r.id}</span>
                    <span className="rounded-md bg-rose-100 px-2 py-0.5 font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                      {r.category}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 font-semibold ${
                        r.status === 'open'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                          : r.status === 'resolved'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                            : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
                      }`}
                    >
                      {r.status === 'open' ? 'Açık' : r.status === 'resolved' ? 'Çözüldü' : 'Reddedildi'}
                    </span>
                    <span className="text-stone-400">
                      {r.reporter_username ? `@${r.reporter_username}` : 'Anonim'} · {r.created_at}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {r.status !== 'resolved' && (
                      <button
                        type="button"
                        onClick={() => updateReportStatus(r.id, 'resolved')}
                        className="rounded-lg bg-clinic-teal px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
                      >
                        Çözüldü
                      </button>
                    )}
                    {r.status !== 'dismissed' && (
                      <button
                        type="button"
                        onClick={() => updateReportStatus(r.id, 'dismissed')}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200"
                      >
                        Reddet
                      </button>
                    )}
                    {r.status !== 'open' && (
                      <button
                        type="button"
                        onClick={() => updateReportStatus(r.id, 'open')}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 font-semibold text-stone-600 dark:border-stone-700 dark:text-stone-300"
                      >
                        Yeniden Aç
                      </button>
                    )}
                  </div>
                </div>
                {r.target_ref && (
                  <div className="mt-2 font-semibold text-stone-700 dark:text-stone-200">
                    Hedef: {r.target_ref}
                  </div>
                )}
                <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-stone-700 dark:text-stone-300">
                  {r.reason}
                </p>
                {r.contact_note && (
                  <div className="mt-2 text-[11px] text-stone-500">
                    İletişim: {r.contact_note}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
