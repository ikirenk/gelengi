import React, { useEffect, useState } from 'react';
import { Lightbulb, ThumbsUp } from 'lucide-react';
import { apiFetch } from '../api';
import { getAnonVoterKey } from '../storage';
import type { FeatureRequest, User } from '../types';

interface Props {
  user: User | null;
}

const STATUS_BADGE: Record<FeatureRequest['status'], string> = {
  onerildi: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  inceleniyor: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  planlandi: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  yapildi: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  reddedildi: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
};

export const FeaturesPage: React.FC<Props> = ({ user }) => {
  const [features, setFeatures] = useState<FeatureRequest[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('genel');
  const [msg, setMsg] = useState('');

  const load = async () => {
    const res = await apiFetch<{ features: FeatureRequest[] }>('/api/features');
    setFeatures(res.features);
  };

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const submitFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      const res = await apiFetch<{ feature: FeatureRequest }>('/api/features', {
        method: 'POST',
        body: JSON.stringify({ title, description, category }),
      });
      setFeatures((prev) => [res.feature, ...prev]);
      setTitle('');
      setDescription('');
      setMsg('Özellik talebin eklendi.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Gönderilemedi.');
    }
  };

  const vote = async (id: number) => {
    setMsg('');
    try {
      const res = await apiFetch<{ feature: { id: number; votes_count: number } }>(`/api/features/${id}/vote`, {
        method: 'POST',
        body: JSON.stringify({ voter_key: getAnonVoterKey() }),
      });
      setFeatures((prev) => prev.map((f) => (f.id === id ? { ...f, votes_count: res.feature.votes_count } : f)));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Oy verilemedi.');
    }
  };

  const changeStatus = async (id: number, status: FeatureRequest['status']) => {
    const res = await apiFetch<{ feature: FeatureRequest }>(`/api/features/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    setFeatures((prev) => prev.map((f) => (f.id === id ? res.feature : f)));
  };

  const isStaff = Boolean(user && (user.isAdmin || user.roles.some((r) => r.role === 'moderator')));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">Özellik Ekleme Talepleri</h1>
        <p className="text-xs text-stone-600 dark:text-stone-400">
          Uygulamada görmek istediğin yeni özellikleri öner, mevcut önerilere oy ver.
        </p>
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <form
          onSubmit={submitFeature}
          className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-1 dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <div className="flex items-center gap-2 text-sm font-bold">
            <Lightbulb className="h-4 w-4 text-clinic-amber" />
            Yeni Özellik Öner
          </div>
          <input
            required
            minLength={4}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Kısa başlık"
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
          >
            <option value="genel">Genel</option>
            <option value="ozet">Notlar &amp; Özet</option>
            <option value="flashcard">Flashcard &amp; Anki</option>
            <option value="sozlu">Sözlü Simülatörü</option>
            <option value="ses">Ses Kaydı &amp; Transkript</option>
          </select>
          <textarea
            required
            minLength={10}
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Nasıl çalışmasını istersin?"
            className="w-full rounded-xl border border-stone-300 bg-white p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Talebi Gönder
          </button>
        </form>

        <div className="space-y-3 lg:col-span-2">
          {features.map((f) => (
            <div
              key={f.id}
              className="flex items-start justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={`rounded-md px-2 py-0.5 font-semibold ${STATUS_BADGE[f.status]}`}>
                    {f.status}
                  </span>
                  <span className="rounded bg-stone-100 px-2 py-0.5 dark:bg-stone-800">{f.category}</span>
                  <span className="text-stone-500">{f.author_label}</span>
                </div>
                <h2 className="text-sm font-bold">{f.title}</h2>
                <p className="text-xs text-stone-600 dark:text-stone-400">{f.description}</p>
                {isStaff && (
                  <select
                    value={f.status}
                    onChange={(e) => changeStatus(f.id, e.target.value as FeatureRequest['status'])}
                    className="mt-2 rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px] dark:border-stone-700 dark:bg-stone-900"
                  >
                    <option value="onerildi">önerildi</option>
                    <option value="inceleniyor">inceleniyor</option>
                    <option value="planlandi">planlandı</option>
                    <option value="yapildi">yapıldı</option>
                    <option value="reddedildi">reddedildi</option>
                  </select>
                )}
              </div>

              <button
                type="button"
                onClick={() => vote(f.id)}
                className="flex shrink-0 flex-col items-center rounded-xl border border-stone-200 px-3 py-2 text-xs font-bold hover:border-clinic-teal dark:border-stone-700"
              >
                <ThumbsUp className="mb-0.5 h-4 w-4 text-clinic-teal" />
                {f.votes_count}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
