import React, { useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  BrainCircuit,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  Mic,
  Plus,
  RotateCcw,
  Search,
  Star,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { ContentDisclaimerBox } from '../components/LegalNoticeModal';
import { ClozeProvider, MarkdownBlock } from '../components/MarkdownBlock';
import {
  getAnonBookmarks,
  getAnonOralSm2Map,
  getAnonTopicProgress,
  recordAnonActivity,
  recordAnonMistake,
  setAnonOralSm2State,
  toggleAnonBookmark,
} from '../storage';
import type { Course, OralQuestion, Term, TopicDetail, TopicListItem, User } from '../types';

interface Props {
  user: User | null;
  activeTerm: Term | null;
  onOpenTopic: (topicId: number) => void;
}

type OralMode = 'sm2' | 'sim' | 'summaries';

interface OralStats {
  total: number;
  reviewed_count: number;
  new_count: number;
  young_count: number;
  mature_count: number;
  due_today: number;
  due_reviews: number;
  due_tomorrow: number;
  due_7d: number;
  avg_ease: number;
  upcoming_7d: Array<{ day_offset: number; label: string; due_count: number }>;
}

function previewSm2Interval(qualityChoice: 1 | 2 | 3 | 4, ease = 2.5, interval = 0, reps = 0): number {
  const qMap: Record<number, number> = { 1: 1, 2: 3, 3: 4, 4: 5 };
  const q = qMap[qualityChoice] ?? 4;
  if (q < 3) return 1;
  if (reps === 0) return 1;
  if (reps === 1) return 6;
  return Math.max(1, Math.round(interval * ease));
}

export const OralSimulatorPage: React.FC<Props> = ({ user, activeTerm, onOpenTopic }) => {
  const [mode, setMode] = useState<OralMode>('sm2');
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [examiners, setExaminers] = useState<string[]>([]);
  const [examinerFilter, setExaminerFilter] = useState<string>('all');
  const [difficulty, setDifficulty] = useState<string>('all');
  const [onlyStudied, setOnlyStudied] = useState(false);
  const [summarySearch, setSummarySearch] = useState('');
  const [questions, setQuestions] = useState<OralQuestion[]>([]);

  // Aralıklı Tekrar (SM-2 / Anki) durumu
  const [oralStats, setOralStats] = useState<OralStats | null>(null);
  const [sm2Queue, setSm2Queue] = useState<OralQuestion[]>([]);
  const [sm2Index, setSm2Index] = useState(0);
  const [sm2ShowAnswer, setSm2ShowAnswer] = useState(false);
  const [sm2Notice, setSm2Notice] = useState('');
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<number>>(new Set());

  // Yerel Tarayıcı Seslendirme (Türkçe TTS, 1x–3x)
  const [ttsRate, setTtsRate] = useState<number>(1);
  const [autoRead, setAutoRead] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);

  // Sınav Simülasyonu durumu
  const [inSession, setInSession] = useState(false);
  const [qIndex, setQIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(120);
  const [revealModel, setRevealModel] = useState(false);
  const [checkedPoints, setCheckedPoints] = useState<Record<number, number[]>>({});
  const [result, setResult] = useState<{
    total_expected: number;
    matched_count: number;
    percent: number;
    xp_earned: number;
  } | null>(null);
  const [xpTotal, setXpTotal] = useState<number>(() => Number(localStorage.getItem('gelengi_oral_xp') || 0));

  // Sözlü Konu Özetleri durumu
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [topicDetail, setTopicDetail] = useState<TopicDetail | null>(null);
  const [summaryClozeMode, setSummaryClozeMode] = useState(false);
  const [summaryClozeReveal, setSummaryClozeReveal] = useState(0);
  const [summaryClozeHide, setSummaryClozeHide] = useState(0);

  // Sözlü çıkmışı ekleme/düzenleme öneri modalı
  const [modalMode, setModalMode] = useState<'add' | 'edit' | null>(null);
  const [formPrompt, setFormPrompt] = useState('');
  const [formFollowUp, setFormFollowUp] = useState('');
  const [formPoints, setFormPoints] = useState('');
  const [formModelAnswer, setFormModelAnswer] = useState('');
  const [formReason, setFormReason] = useState('');
  const [oralDisclaimer, setOralDisclaimer] = useState(false);
  const [notice, setNotice] = useState('');

  const loadSyllabusAndQuestions = async () => {
    if (!activeTerm || activeTerm.kind !== 'staj') {
      setQuestions([]);
      setTopics([]);
      setCourses([]);
      return;
    }

    const params = new URLSearchParams({ term_id: String(activeTerm.id) });
    if (courseFilter !== 'all') params.set('course_id', courseFilter);
    if (examinerFilter !== 'all') params.set('examiner', examinerFilter);
    if (difficulty !== 'all') params.set('difficulty', difficulty);
    if (onlyStudied) {
      if (user) {
        params.set('studiedOnly', 'true');
      } else {
        const completedIds = Object.entries(getAnonTopicProgress())
          .filter(([, st]) => st === 'completed')
          .map(([id]) => id);
        params.set('topicIds', completedIds.join(','));
      }
    }

    const [qRes, sylRes] = await Promise.all([
      apiFetch<{ questions: OralQuestion[]; examiners?: string[] }>(
        `/api/oral/questions?${params.toString()}`
      ),
      apiFetch<{ courses: Course[]; topics: TopicListItem[] }>(`/api/curriculum/terms/${activeTerm.id}/syllabus`),
    ]);
    setQuestions(qRes.questions);
    setExaminers(qRes.examiners || []);
    setCourses(sylRes.courses);
    setTopics(sylRes.topics);
    setSelectedTopicId((prev) => {
      if (prev && sylRes.topics.some((t) => t.id === prev)) return prev;
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
        return sylRes.topics[0]?.id || null;
      }
      return null;
    });
    loadOralStats(qRes.questions).catch(() => undefined);
  };

  const loadOralStats = async (questionList?: OralQuestion[]) => {
    if (!activeTerm || activeTerm.kind !== 'staj') {
      setOralStats(null);
      return;
    }
    if (user) {
      const params = new URLSearchParams({ term_id: String(activeTerm.id) });
      if (courseFilter !== 'all') params.set('course_id', courseFilter);
      const res = await apiFetch<OralStats>(`/api/oral/stats?${params.toString()}`);
      setOralStats(res);
      return;
    }

    const pool = questionList ?? questions;
    const anonMap = getAnonOralSm2Map();
    const now = new Date();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let reviewed = 0;
    let young = 0;
    let mature = 0;
    let dueRev = 0;
    let dueTomorrow = 0;
    let due7 = 0;
    let easeSum = 0;
    const buckets = [0, 0, 0, 0, 0, 0, 0];

    for (const q of pool) {
      const s = anonMap[q.id];
      if (!s) continue;
      reviewed += 1;
      if (s.interval_days >= 21) mature += 1;
      else young += 1;
      easeSum += s.ease_factor || 2.5;
      const due = new Date(s.due_at);
      if (due <= now) dueRev += 1;
      const diffDays = Math.floor((due.getTime() - todayEnd.getTime()) / (24 * 60 * 60 * 1000)) + 1;
      const clamped = Math.max(0, diffDays);
      if (clamped === 1) dueTomorrow += 1;
      if (clamped <= 6) {
        due7 += 1;
        buckets[clamped] += 1;
      }
    }

    const total = pool.length;
    const newCount = Math.max(0, total - reviewed);
    setOralStats({
      total,
      reviewed_count: reviewed,
      new_count: newCount,
      young_count: young,
      mature_count: mature,
      due_today: newCount + dueRev,
      due_reviews: dueRev,
      due_tomorrow: dueTomorrow,
      due_7d: due7,
      avg_ease: reviewed > 0 ? Number((easeSum / reviewed).toFixed(2)) : 2.5,
      upcoming_7d: buckets.map((cnt, idx) => ({
        day_offset: idx,
        label: idx === 0 ? 'Bugün' : idx === 1 ? 'Yarın' : `+${idx}g`,
        due_count: cnt,
      })),
    });
  };

  useEffect(() => {
    setInSession(false);
    setSm2Queue([]);
    setResult(null);
    loadSyllabusAndQuestions().catch(() => undefined);
  }, [activeTerm?.id, activeTerm?.kind, courseFilter, examinerFilter, difficulty, onlyStudied, user]);

  useEffect(() => {
    if (!selectedTopicId || mode !== 'summaries') return;
    apiFetch<{ topic: TopicDetail }>(`/api/curriculum/topics/${selectedTopicId}`)
      .then((d) => setTopicDetail(d.topic))
      .catch(() => undefined);
  }, [selectedTopicId, mode]);

  useEffect(() => {
    if (!inSession || secondsLeft <= 0) return;
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [inSession, secondsLeft]);

  useEffect(() => {
    if (user) {
      apiFetch<{ ids: { oral: number[] } }>('/api/notes/bookmarks')
        .then((res) => setBookmarkedIds(new Set(res.ids.oral)))
        .catch(() => undefined);
    } else {
      setBookmarkedIds(new Set(getAnonBookmarks().oral));
    }
  }, [user?.id]);

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  const speakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSm2Notice('Bu tarayıcı yerel seslendirmeyi desteklemiyor.');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'tr-TR';
    utter.rate = ttsRate;
    const voices = window.speechSynthesis.getVoices();
    const trVoice = voices.find((v) => v.lang.toLowerCase().startsWith('tr'));
    if (trVoice) utter.voice = trVoice;
    utter.onstart = () => setSpeaking(true);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  useEffect(() => {
    if (!autoRead) return;
    const targetQ =
      mode === 'sm2' ? sm2Queue[sm2Index] : mode === 'sim' && inSession ? questions[qIndex] : null;
    if (targetQ) {
      const full = targetQ.follow_up
        ? `${targetQ.prompt}. Ek soru: ${targetQ.follow_up}`
        : targetQ.prompt;
      speakText(full);
    }
  }, [autoRead, mode, sm2Index, sm2Queue, qIndex, inSession, ttsRate]);

  useEffect(() => {
    if (mode !== 'sm2' || sm2Queue.length === 0 || modalMode !== null) return;
    const current = sm2Queue[sm2Index];
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!sm2ShowAnswer) setSm2ShowAnswer(true);
      } else if (e.key === 'Escape') {
        stopSpeaking();
        setSm2Queue([]);
        loadOralStats().catch(() => undefined);
      } else if (sm2ShowAnswer && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        rateSm2Question(current, Number(e.key) as 1 | 2 | 3 | 4).catch(() => undefined);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, sm2Queue, sm2Index, sm2ShowAnswer, modalMode]);

  const toggleOralStar = async (questionId: number) => {
    if (user) {
      try {
        const res = await apiFetch<{ bookmarked: boolean }>('/api/notes/bookmarks/toggle', {
          method: 'POST',
          body: JSON.stringify({ item_type: 'oral', item_id: questionId }),
        });
        setBookmarkedIds((prev) => {
          const next = new Set(prev);
          if (res.bookmarked) next.add(questionId);
          else next.delete(questionId);
          return next;
        });
      } catch {
        // ignore
      }
      return;
    }
    const nowStarred = toggleAnonBookmark('oral', questionId);
    setBookmarkedIds((prev) => {
      const next = new Set(prev);
      if (nowStarred) next.add(questionId);
      else next.delete(questionId);
      return next;
    });
  };

  if (!activeTerm || activeTerm.kind !== 'staj') {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
        Sözlü bölümü yalnızca Dönem 4 ve Dönem 5 stajları için aktiftir. Üst menüden bir staj seçtiğinizde sözlü simülatörü açılır.
      </div>
    );
  }

  const startSm2Study = async (includeAll: boolean, difficultOnly = false) => {
    setSm2Notice('');
    const params = new URLSearchParams({ term_id: String(activeTerm.id) });
    if (courseFilter !== 'all') params.set('course_id', courseFilter);
    if (examinerFilter !== 'all') params.set('examiner', examinerFilter);
    if (difficultOnly && user) {
      params.set('difficultOnly', 'true');
    }
    if (onlyStudied && !difficultOnly) {
      if (user) {
        params.set('studiedOnly', 'true');
      } else {
        const completedIds = Object.entries(getAnonTopicProgress())
          .filter(([, st]) => st === 'completed')
          .map(([id]) => id);
        if (completedIds.length === 0) {
          setSm2Notice('Henüz "Notunu Okudum" işaretlediğin bir konu yok. Ders Programından okuduklarını işaretle veya tüm konuları aç.');
          return;
        }
        params.set('topicIds', completedIds.join(','));
      }
    }
    if (includeAll || difficultOnly) params.set('includeAll', 'true');

    const res = await apiFetch<{ questions: OralQuestion[] }>(`/api/oral/study?${params.toString()}`);
    let list = res.questions;
    if (!user && difficultOnly) {
      const anonMap = getAnonOralSm2Map();
      list = list.filter((q) => {
        const s = anonMap[q.id];
        return Boolean(s && (s.ease_factor < 2.1 || s.interval_days <= 1));
      });
    } else if (!user && !includeAll) {
      const anonMap = getAnonOralSm2Map();
      const nowIso = new Date().toISOString();
      list = list.filter((q) => !anonMap[q.id]?.due_at || anonMap[q.id].due_at <= nowIso);
    }

    if (list.length === 0) {
      setSm2Notice(
        difficultOnly
          ? 'Zorlandığın (Tekrar / Zor) sözlü sorusu bulunmuyor.'
          : 'Şu an tekrarı gelmiş sözlü sorusu yok. İstersen tüm soruları karışık çalışabilirsin.'
      );
      return;
    }

    // Karıştır
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }

    setSm2Queue(list);
    setSm2Index(0);
    setSm2ShowAnswer(false);
  };

  const rateSm2Question = async (q: OralQuestion, quality: 1 | 2 | 3 | 4) => {
    const anonMap = getAnonOralSm2Map();
    const prev = anonMap[q.id];
    const res = await apiFetch<{
      review: { ease_factor: number; interval_days: number; repetitions: number; due_at: string };
    }>(`/api/oral/questions/${q.id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        quality,
        prev_ease: prev?.ease_factor ?? q.ease_factor,
        prev_interval: prev?.interval_days ?? q.interval_days,
        prev_reps: prev?.repetitions ?? q.repetitions,
      }),
    });

    if (!user) {
      setAnonOralSm2State(q.id, res.review);
      recordAnonActivity('oral', 1);
      if (quality === 1) {
        recordAnonMistake('oral', q.id, {
          prompt: q.prompt,
          answer: q.model_answer,
          explanation: q.follow_up,
          topic_id: q.topic_id,
          topic_title: q.topic_title,
        });
      }
    }
    stopSpeaking();
    loadOralStats().catch(() => undefined);

    setSm2ShowAnswer(false);
    if (sm2Index + 1 < sm2Queue.length) {
      setSm2Index((i) => i + 1);
    } else {
      setSm2Queue([]);
      setSm2Notice('Sözlü aralıklı tekrar turu tamamlandı.');
    }
  };

  const startSession = () => {
    if (questions.length === 0) return;
    setInSession(true);
    setQIndex(0);
    setSecondsLeft(120);
    setRevealModel(false);
    setCheckedPoints({});
    setResult(null);
  };

  const togglePoint = (qId: number, idx: number) => {
    setCheckedPoints((prev) => {
      const curr = prev[qId] || [];
      const next = curr.includes(idx) ? curr.filter((x) => x !== idx) : [...curr, idx];
      return { ...prev, [qId]: next };
    });
  };

  const finishSession = async () => {
    const answers = questions.slice(0, 10).map((q) => ({
      question_id: q.id,
      matched_points: checkedPoints[q.id] || [],
    }));
    const res = await apiFetch<{
      total_expected: number;
      matched_count: number;
      percent: number;
      xp_earned: number;
    }>('/api/oral/sessions/score', {
      method: 'POST',
      body: JSON.stringify({ answers }),
    });
    setResult(res);
    setInSession(false);
    const nextXp = xpTotal + res.xp_earned;
    setXpTotal(nextXp);
    localStorage.setItem('gelengi_oral_xp', String(nextXp));
  };

  const openAddModal = () => {
    setModalMode('add');
    setFormPrompt('');
    setFormFollowUp('');
    setFormPoints('');
    setFormModelAnswer('');
    setFormReason('');
    setOralDisclaimer(false);
    setNotice('');
  };

  const openEditModal = (q: OralQuestion) => {
    setModalMode('edit');
    setFormPrompt(q.prompt);
    setFormFollowUp(q.follow_up);
    setFormPoints(q.expected_points.join('\n'));
    setFormModelAnswer(q.model_answer);
    setFormReason('');
    setOralDisclaimer(false);
    setNotice('');
  };

  const submitOralProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oralDisclaimer) return;
    const expected_points = formPoints
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const targetQ = mode === 'sm2' ? sm2Queue[sm2Index] : questions[qIndex];
    await apiFetch('/api/proposals', {
      method: 'POST',
      body: JSON.stringify({
        target_type: modalMode === 'add' ? 'oral_question_add' : 'oral_question_edit',
        target_id: modalMode === 'edit' && targetQ ? targetQ.id : null,
        term_id: activeTerm.id,
        payload: {
          prompt: formPrompt,
          follow_up: formFollowUp,
          expected_points,
          model_answer: formModelAnswer,
          is_high_yield: true,
        },
        reason: formReason,
      }),
    });
    setNotice('Sözlü önerisi moderatör onayına gönderildi.');
    setTimeout(() => setModalMode(null), 900);
  };

  const simPool = questions.slice(0, 10);
  const currentQ = simPool[qIndex];
  const currentSm2 = sm2Queue[sm2Index];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{activeTerm.name} — Sözlü Merkezi</h1>
          <p className="text-xs text-stone-600 dark:text-stone-400">
            Sözlü çıkmışlarını Anki benzeri aralıklı tekrarla (SM-2) çöz, süreli sınava gir veya sözlü konu özetlerini oku.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 px-3 py-2 text-xs font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
            <Award className="h-4 w-4" />
            {xpTotal} XP
          </span>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <Plus className="h-4 w-4" />
            Yeni Sözlü Çıkmışı Öner
          </button>
        </div>
      </div>

      {/* Mod Sekmeleri */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setMode('sm2')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold ${
            mode === 'sm2'
              ? 'bg-clinic-teal text-white'
              : 'border border-stone-200 bg-white dark:border-stone-700 dark:bg-clinic-darkSurface'
          }`}
        >
          <BrainCircuit className="h-4 w-4" />
          Aralıklı Tekrar (SM-2)
        </button>
        <button
          type="button"
          onClick={() => setMode('sim')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold ${
            mode === 'sim'
              ? 'bg-clinic-teal text-white'
              : 'border border-stone-200 bg-white dark:border-stone-700 dark:bg-clinic-darkSurface'
          }`}
        >
          <Mic className="h-4 w-4" />
          Sınav Simülasyonu
        </button>
        <button
          type="button"
          onClick={() => setMode('summaries')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold ${
            mode === 'summaries'
              ? 'bg-clinic-teal text-white'
              : 'border border-stone-200 bg-white dark:border-stone-700 dark:bg-clinic-darkSurface'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          Sözlü Konu Özetleri ({topics.length})
        </button>
      </div>

      {/* Sözlü Spaced Repetition (Anki Benzeri) İstatistikleri */}
      {mode === 'sm2' && oralStats && oralStats.total > 0 && !inSession && sm2Queue.length === 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-stone-800 dark:text-stone-200">
              <BarChart3 className="h-4 w-4 text-clinic-teal" />
              Sözlü Spaced Repetition İstatistikleri &amp; Scheduling
            </span>
            <span className="text-[11px] text-stone-500">
              Ort. Kolaylık: <strong>{oralStats.avg_ease.toFixed(2)}x</strong> · 7 gün içinde tekrar: <strong>{oralStats.due_7d}</strong>
            </span>
          </div>

          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-sky-50 px-3 py-2 dark:bg-sky-950/40">
              <div className="text-[11px] text-sky-700 dark:text-sky-300">Yeni Soru</div>
              <div className="text-base font-extrabold text-sky-900 dark:text-sky-100">{oralStats.new_count}</div>
            </div>
            <div className="rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-950/40">
              <div className="text-[11px] text-amber-700 dark:text-amber-300">Genç (&lt;21g)</div>
              <div className="text-base font-extrabold text-amber-900 dark:text-amber-100">{oralStats.young_count}</div>
            </div>
            <div className="rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950/40">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Olgun (≥21g)</div>
              <div className="text-base font-extrabold text-emerald-900 dark:text-emerald-100">{oralStats.mature_count}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-3 py-2 dark:bg-stone-800">
              <div className="text-[11px] text-stone-600 dark:text-stone-400">Bugün Tekrar</div>
              <div className="text-base font-extrabold text-stone-900 dark:text-stone-100">{oralStats.due_reviews}</div>
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-semibold text-stone-500">
              Gelecek 7 Gün Planlanan Tekrarlar
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {(() => {
                const maxVal = Math.max(1, ...oralStats.upcoming_7d.map((d) => d.due_count));
                return oralStats.upcoming_7d.map((day) => {
                  const pct = Math.round((day.due_count / maxVal) * 100);
                  return (
                    <div key={day.day_offset} className="flex flex-col items-center gap-1">
                      <div className="flex h-10 w-full items-end rounded bg-stone-100 p-0.5 dark:bg-stone-800">
                        <div
                          className="w-full rounded-xs bg-clinic-teal transition-all"
                          style={{ height: day.due_count > 0 ? `${Math.max(12, pct)}%` : '0%' }}
                        />
                      </div>
                      <span className="text-[10px] font-bold">{day.due_count}</span>
                      <span className="text-[10px] text-stone-500">{day.label}</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Ders Filtresi (SM-2 ve Simülasyon için) */}
      {mode !== 'summaries' && !inSession && sm2Queue.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="flex flex-wrap gap-2">
            <select
              value={courseFilter}
              onChange={(e) => {
                setCourseFilter(e.target.value);
                setExaminerFilter('all');
              }}
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              <option value="all">Tüm Dersler ({questions.length} soru)</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={examinerFilter}
              onChange={(e) => setExaminerFilter(e.target.value)}
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              <option value="all">Tüm Hocalar</option>
              {examiners.map((ex) => (
                <option key={ex} value={ex}>
                  {ex}
                </option>
              ))}
            </select>

            {mode === 'sim' && (
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
              >
                <option value="all">Tüm Zorluklar</option>
                <option value="kolay">Kolay</option>
                <option value="orta">Orta</option>
                <option value="zor">Zor</option>
              </select>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold dark:border-stone-700 dark:bg-stone-900">
              <input
                type="checkbox"
                checked={onlyStudied}
                onChange={(e) => setOnlyStudied(e.target.checked)}
                className="accent-clinic-teal"
              />
              <span>Sadece Notunu Okuduğum Konular</span>
            </label>
          </div>

          {mode === 'sm2' ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => startSm2Study(false)}
                className="inline-flex items-center gap-2 rounded-xl bg-clinic-teal px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800"
              >
                <BrainCircuit className="h-4 w-4" />
                Tekrarı Gelenleri Çalış
              </button>
              <button
                type="button"
                onClick={() => startSm2Study(true)}
                className="rounded-xl border border-stone-300 px-4 py-2.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
              >
                Tümünü Karışık Çalış
              </button>
              <button
                type="button"
                onClick={() => startSm2Study(true, true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <Flame className="h-3.5 w-3.5" />
                Zorlandıklarım
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={simPool.length === 0}
              onClick={startSession}
              className="inline-flex items-center gap-2 rounded-xl bg-clinic-amber px-5 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <Mic className="h-4 w-4" />
              Simülasyonu Başlat ({simPool.length} soru)
            </button>
          )}
        </div>
      )}

      {sm2Notice && mode === 'sm2' && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {sm2Notice}
        </div>
      )}

      {/* SM-2 Kart Ekranı */}
      {mode === 'sm2' && currentSm2 && (
        <div className="mx-auto max-w-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
            <span className="font-semibold text-stone-700 dark:text-stone-200">
              Soru {sm2Index + 1} / {sm2Queue.length} — {currentSm2.course_name || currentSm2.term_name}
              {currentSm2.topic_title ? ` / ${currentSm2.topic_title}` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setSm2Queue([]);
                loadOralStats().catch(() => undefined);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
              Oturumu Bitir
            </button>
          </div>

          {/* Yerel Türkçe Seslendirme (TTS 1x–3x) Çubuğu */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900/50">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (speaking) stopSpeaking();
                  else
                    speakText(
                      currentSm2.follow_up
                        ? `${currentSm2.prompt}. Ek soru: ${currentSm2.follow_up}`
                        : currentSm2.prompt
                    );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-clinic-teal px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
              >
                {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                {speaking ? 'Sustur' : 'Soruyu Sesli Oku'}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={autoRead}
                  onChange={(e) => setAutoRead(e.target.checked)}
                  className="accent-clinic-teal"
                />
                <span>Otomatik Oku</span>
              </label>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-stone-500">Hız:</span>
              {[1, 1.5, 2, 2.5, 3].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTtsRate(r)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    ttsRate === r
                      ? 'bg-clinic-teal text-white'
                      : 'border border-stone-200 bg-white text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
          </div>

          {oralStats && oralStats.total > 0 && (
            <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
              <div className="rounded-xl bg-sky-50 px-2 py-1.5 dark:bg-sky-950/40">
                <div className="text-sky-700 dark:text-sky-300">Yeni</div>
                <div className="font-extrabold text-sky-900 dark:text-sky-100">{oralStats.new_count}</div>
              </div>
              <div className="rounded-xl bg-amber-50 px-2 py-1.5 dark:bg-amber-950/40">
                <div className="text-amber-700 dark:text-amber-300">Genç (&lt;21g)</div>
                <div className="font-extrabold text-amber-900 dark:text-amber-100">{oralStats.young_count}</div>
              </div>
              <div className="rounded-xl bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/40">
                <div className="text-emerald-700 dark:text-emerald-300">Olgun (≥21g)</div>
                <div className="font-extrabold text-emerald-900 dark:text-emerald-100">{oralStats.mature_count}</div>
              </div>
              <div className="rounded-xl bg-stone-100 px-2 py-1.5 dark:bg-stone-800">
                <div className="text-stone-600 dark:text-stone-400">Bugün Tekrar</div>
                <div className="font-extrabold text-stone-900 dark:text-stone-100">{oralStats.due_reviews}</div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-stone-100 px-2 py-0.5 font-semibold dark:bg-stone-800">
                  {currentSm2.course_name || 'Sözlü'}
                </span>
                {currentSm2.examiner_surname && (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                    Soran: {currentSm2.examiner_surname}
                  </span>
                )}
                {currentSm2.topic_id && (
                  <button
                    type="button"
                    onClick={() => onOpenTopic(currentSm2.topic_id!)}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-semibold text-clinic-teal hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-800 dark:text-emerald-400"
                  >
                    <BookOpen className="h-3 w-3" />
                    Konu Özetine Git
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => toggleOralStar(currentSm2.id)}
                  title={bookmarkedIds.has(currentSm2.id) ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                  className={`rounded-lg border p-1 transition ${
                    bookmarkedIds.has(currentSm2.id)
                      ? 'border-amber-300 bg-amber-50 text-amber-500 dark:border-amber-800 dark:bg-amber-950/40'
                      : 'border-stone-200 text-stone-400 hover:text-amber-500 dark:border-stone-700'
                  }`}
                >
                  <Star className="h-3.5 w-3.5" fill={bookmarkedIds.has(currentSm2.id) ? 'currentColor' : 'none'} />
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(currentSm2)}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 font-semibold hover:bg-stone-50 dark:border-stone-700"
                >
                  <Edit3 className="h-3 w-3" />
                  Düzenle Öner
                </button>
              </div>
            </div>

            <h2 className="text-base font-bold leading-snug">{currentSm2.prompt}</h2>
            {currentSm2.follow_up && (
              <p className="mt-2 text-xs text-stone-600 dark:text-stone-400">
                <strong>Ek Soru:</strong> {currentSm2.follow_up}
              </p>
            )}

            {!sm2ShowAnswer ? (
              <button
                type="button"
                onClick={() => setSm2ShowAnswer(true)}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-clinic-teal py-3 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                <Eye className="h-4 w-4" />
                Model Cevabı Göster
              </button>
            ) : (
              <div className="mt-5 space-y-4 border-t border-stone-200 pt-4 dark:border-stone-700">
                <div className="rounded-xl bg-emerald-50/70 p-3.5 text-sm dark:bg-emerald-950/30">
                  <div className="mb-1 text-xs font-bold text-clinic-teal">Model Yanıt</div>
                  <p className="whitespace-pre-line">{currentSm2.model_answer}</p>
                </div>

                {currentSm2.expected_points.length > 0 && (
                  <ul className="list-inside list-disc space-y-1 text-xs text-stone-700 dark:text-stone-300">
                    {currentSm2.expected_points.map((pt, idx) => (
                      <li key={idx}>{pt}</li>
                    ))}
                  </ul>
                )}

                {(() => {
                  const anonPrev = !user ? getAnonOralSm2Map()[currentSm2.id] : undefined;
                  const e = anonPrev?.ease_factor ?? currentSm2.ease_factor ?? 2.5;
                  const ivl = anonPrev?.interval_days ?? currentSm2.interval_days ?? 0;
                  const reps = anonPrev?.repetitions ?? currentSm2.repetitions ?? 0;
                  return (
                    <div className="grid grid-cols-4 gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => rateSm2Question(currentSm2, 1)}
                        className="rounded-xl bg-rose-100 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-200 dark:bg-rose-950/70 dark:text-rose-200"
                      >
                        Tekrar (1g)
                      </button>
                      <button
                        type="button"
                        onClick={() => rateSm2Question(currentSm2, 2)}
                        className="rounded-xl bg-amber-100 py-2.5 text-xs font-bold text-amber-800 hover:bg-amber-200 dark:bg-amber-950/70 dark:text-amber-200"
                      >
                        Zor ({previewSm2Interval(2, e, ivl, reps)}g)
                      </button>
                      <button
                        type="button"
                        onClick={() => rateSm2Question(currentSm2, 3)}
                        className="rounded-xl bg-emerald-100 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200"
                      >
                        İyi ({previewSm2Interval(3, e, ivl, reps)}g)
                      </button>
                      <button
                        type="button"
                        onClick={() => rateSm2Question(currentSm2, 4)}
                        className="rounded-xl bg-sky-100 py-2.5 text-xs font-bold text-sky-800 hover:bg-sky-200 dark:bg-sky-950/70 dark:text-sky-200"
                      >
                        Kolay ({previewSm2Interval(4, e, ivl, reps)}g)
                      </button>
                    </div>
                  );
                })()}
                <div className="text-center text-[11px] text-stone-400">
                  Kısayol: Space Cevabı Göster · 1-4 Puanla · Esc Oturumu Bitir
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sınav Simülasyonu Ekranı */}
      {mode === 'sim' && result && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/30">
          <h2 className="text-base font-bold text-clinic-teal">Sözlü Oturumu Tamamlandı</h2>
          <p className="mt-1 text-sm">
            {result.total_expected} beklenen noktadan <strong>{result.matched_count}</strong> tanesini yakaladın (%{result.percent}). Kazanılan XP: <strong>+{result.xp_earned}</strong>
          </p>
        </div>
      )}

      {mode === 'sim' && inSession && currentQ && (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-clinic-teal">
                Soru {qIndex + 1} / {simPool.length}
              </span>
              <span className="rounded bg-stone-100 px-2 py-0.5 dark:bg-stone-800">
                {currentQ.course_name || currentQ.term_name}
              </span>
              {currentQ.examiner_surname && (
                <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                  Soran: {currentQ.examiner_surname}
                </span>
              )}
              {currentQ.topic_id && (
                <button
                  type="button"
                  onClick={() => onOpenTopic(currentQ.topic_id!)}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-semibold text-clinic-teal hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-800 dark:text-emerald-400"
                >
                  <BookOpen className="h-3 w-3" />
                  {currentQ.topic_title ? `${currentQ.topic_title} · Konu Özetine Git` : 'Konu Özetine Git'}
                </button>
              )}
              {currentQ.is_high_yield === 1 && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                  <Flame className="h-3 w-3" /> High-Yield
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1 font-mono font-bold text-clinic-amber">
                <Timer className="h-4 w-4" />
                {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => openEditModal(currentQ)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1 font-semibold hover:bg-stone-50 dark:border-stone-700"
              >
                <Edit3 className="h-3 w-3" />
                Soruyu Düzenle Öner
              </button>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900/50">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (speaking) stopSpeaking();
                  else
                    speakText(
                      currentQ.follow_up
                        ? `${currentQ.prompt}. Takip sorusu: ${currentQ.follow_up}`
                        : currentQ.prompt
                    );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-clinic-teal px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
              >
                {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                {speaking ? 'Sustur' : 'Sesli Oku'}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={autoRead}
                  onChange={(e) => setAutoRead(e.target.checked)}
                  className="accent-clinic-teal"
                />
                <span>Otomatik Oku</span>
              </label>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-stone-500">Hız:</span>
              {[1, 1.5, 2, 2.5, 3].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTtsRate(r)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    ttsRate === r
                      ? 'bg-clinic-teal text-white'
                      : 'border border-stone-200 bg-white text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-stone-50 p-4 dark:bg-stone-900">
            <div className="text-xs font-bold uppercase text-stone-500">Sözlü Sorusu</div>
            <p className="mt-1 text-base font-semibold leading-relaxed">{currentQ.prompt}</p>
            {currentQ.follow_up && (
              <p className="mt-3 border-t border-stone-200 pt-2 text-sm text-stone-700 dark:border-stone-700 dark:text-stone-300">
                <strong>Takip Sorusu:</strong> {currentQ.follow_up}
              </p>
            )}
          </div>

          {!revealModel ? (
            <button
              type="button"
              onClick={() => setRevealModel(true)}
              className="mt-4 w-full rounded-xl bg-clinic-teal py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Cevabımı Verdim — Beklenen Maddeleri Aç
            </button>
          ) : (
            <div className="mt-4 space-y-4">
              {currentQ.expected_points.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-stone-600 dark:text-stone-400">
                    <CheckSquare className="h-4 w-4 text-clinic-teal" />
                    Hangilerini eksiksiz söyledin? (İşaretle)
                  </div>
                  <div className="space-y-2">
                    {currentQ.expected_points.map((pt, idx) => {
                      const checked = (checkedPoints[currentQ.id] || []).includes(idx);
                      return (
                        <label
                          key={idx}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 text-sm ${
                            checked
                              ? 'border-clinic-teal bg-emerald-50/70 dark:bg-emerald-950/30'
                              : 'border-stone-200 dark:border-stone-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePoint(currentQ.id, idx)}
                            className="h-4 w-4 accent-clinic-teal"
                          />
                          <span>{pt}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-sm dark:border-emerald-900 dark:bg-emerald-950/20">
                <div className="mb-1 text-xs font-bold text-clinic-teal">Model Yanıt</div>
                <p className="whitespace-pre-line">{currentQ.model_answer}</p>
              </div>

              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setInSession(false);
                    setRevealModel(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-2 text-xs font-semibold dark:border-stone-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Vazgeç
                </button>
                {qIndex + 1 < simPool.length ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQIndex((i) => i + 1);
                      setRevealModel(false);
                      setSecondsLeft(120);
                    }}
                    className="rounded-xl bg-clinic-teal px-5 py-2 text-xs font-semibold text-white"
                  >
                    Sonraki Soru
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={finishSession}
                    className="rounded-xl bg-clinic-amber px-5 py-2 text-xs font-bold text-white"
                  >
                    Puanı Hesapla ve Bitir
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sözlü Konu Özetleri Sekmesi */}
      {mode === 'summaries' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400" />
              <input
                type="search"
                value={summarySearch}
                onChange={(e) => setSummarySearch(e.target.value)}
                placeholder="Sözlü konu modüllerinde ara..."
                className="w-full rounded-xl border border-stone-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-clinic-darkSurface"
              />
            </div>
            <button
              type="button"
              onClick={() => setSummaryClozeMode((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                summaryClozeMode
                  ? 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                  : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              {summaryClozeMode ? 'Aktif Hatırlama Açık' : 'Aktif Hatırlama (Gizle)'}
            </button>
            {summaryClozeMode && (
              <>
                <button
                  type="button"
                  onClick={() => setSummaryClozeReveal((s) => s + 1)}
                  className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold text-clinic-teal dark:border-stone-700 dark:bg-clinic-darkSurface"
                >
                  Hepsini Aç
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryClozeHide((s) => s + 1)}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold text-stone-700 dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Gizle
                </button>
              </>
            )}
          </div>

          <ClozeProvider
            active={summaryClozeMode}
            revealSignal={summaryClozeReveal}
            hideSignal={summaryClozeHide}
          >
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-1.5 rounded-2xl border border-stone-200 bg-white p-3 lg:col-span-1 dark:border-stone-800 dark:bg-clinic-darkSurface">
              <div className="px-2 py-1 text-xs font-bold text-stone-500">
                Sözlü Konu Modülleri (Üzerine basarak aç)
              </div>
              {topics
                .filter((t) =>
                  summarySearch.trim()
                    ? t.title.toLowerCase().includes(summarySearch.trim().toLowerCase())
                    : true
                )
                .map((t) => {
                  const isSelected = selectedTopicId === t.id;
                  return (
                    <div key={t.id} className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setSelectedTopicId((prev) => (prev === t.id ? null : t.id))}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                          isSelected
                            ? 'bg-clinic-teal text-white'
                            : 'hover:bg-stone-100 dark:hover:bg-stone-800'
                        }`}
                      >
                        <span className="truncate">{t.title}</span>
                        {isSelected ? (
                          <ChevronDown className="h-4 w-4 shrink-0 lg:hidden" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 lg:hidden" />
                        )}
                      </button>

                      {/* Mobil Akordeon İçeriği */}
                      {isSelected && topicDetail && topicDetail.id === t.id && (
                        <div className="space-y-3 pb-2 lg:hidden">
                          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                            <h3 className="mb-1.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                              High-Yield Sözlü Özeti
                            </h3>
                            <MarkdownBlock
                              content={
                                topicDetail.oral_super_summary || 'Bu konu için sözlü özeti henüz eklenmemiş.'
                              }
                            />
                          </div>
                          <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-700 dark:bg-stone-900/50">
                            <h3 className="mb-1.5 text-xs font-bold text-clinic-teal">Normal Sözlü Özeti</h3>
                            <MarkdownBlock
                              content={
                                topicDetail.oral_summary || 'Bu konu için normal sözlü özeti henüz eklenmemiş.'
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="hidden space-y-4 lg:col-span-2 lg:block">
              {topicDetail && selectedTopicId === topicDetail.id ? (
                <>
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 dark:border-amber-900 dark:bg-amber-950/30">
                    <h2 className="mb-2 text-sm font-bold text-amber-900 dark:text-amber-300">
                      {topicDetail.title} — High-Yield Sözlü Özeti
                    </h2>
                    <MarkdownBlock
                      content={topicDetail.oral_super_summary || 'Bu konu için sözlü özeti henüz eklenmemiş.'}
                    />
                  </div>
                  <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
                    <h2 className="mb-2 text-sm font-bold text-clinic-teal">
                      {topicDetail.title} — Normal Sözlü Özeti
                    </h2>
                    <MarkdownBlock
                      content={topicDetail.oral_summary || 'Bu konu için normal sözlü özeti henüz eklenmemiş.'}
                    />
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-stone-200 bg-white p-6 text-xs text-stone-500 dark:border-stone-800 dark:bg-clinic-darkSurface">
                  Okumak için soldan bir konu seçin.
                </div>
              )}
            </div>
          </div>
          </ClozeProvider>
        </div>
      )}

      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={submitOralProposal}
            className="w-full max-w-xl space-y-3 rounded-2xl border border-stone-200 bg-white p-6 dark:border-stone-700 dark:bg-clinic-darkSurface"
          >
            <h3 className="text-base font-bold">
              {modalMode === 'add' ? 'Yeni Sözlü Çıkmışı Öner' : 'Sözlü Sorusunu Düzenleme Öner'}
            </h3>
            <p className="text-xs text-stone-500">
              Staj: {activeTerm.name}. Önerin moderatör onayladıktan sonra sözlü bankasına eklenir/güncellenir.
            </p>
            <textarea
              required
              rows={3}
              value={formPrompt}
              onChange={(e) => setFormPrompt(e.target.value)}
              placeholder="Sözlü sorusu..."
              className="w-full rounded-xl border border-stone-300 p-2.5 text-sm dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              value={formFollowUp}
              onChange={(e) => setFormFollowUp(e.target.value)}
              placeholder="Takip sorusu (opsiyonel)"
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <textarea
              rows={3}
              value={formPoints}
              onChange={(e) => setFormPoints(e.target.value)}
              placeholder="Beklenen anahtar maddeler (her satıra 1 madde)"
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <textarea
              required
              rows={2}
              value={formModelAnswer}
              onChange={(e) => setFormModelAnswer(e.target.value)}
              placeholder="Model cevap özeti"
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              value={formReason}
              onChange={(e) => setFormReason(e.target.value)}
              placeholder="Not / kaynak gerekçesi"
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <ContentDisclaimerBox checked={oralDisclaimer} onChange={setOralDisclaimer} />
            {notice && <p className="text-xs font-semibold text-clinic-teal">{notice}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold dark:border-stone-700"
              >
                Kapat
              </button>
              <button
                type="submit"
                className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white"
              >
                Onaya Gönder
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
