import React, { useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { apiFetch } from '../api';
import type { Term } from '../types';

interface Props {
  terms: Term[];
  defaultTermId: number;
  allowTermSwitch?: boolean;
  onImported: () => void;
}

export const CsvImportPanel: React.FC<Props> = ({
  terms,
  defaultTermId,
  allowTermSwitch = false,
  onImported,
}) => {
  const [termId, setTermId] = useState<number>(defaultTermId);
  const [csvText, setCsvText] = useState('');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resultMsg, setResultMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setResultMsg('');
    setErrMsg('');
    try {
      const targetTerm = allowTermSwitch ? termId : defaultTermId;
      const res = await apiFetch<{
        imported_topics: number;
        created_courses: number;
        skipped_rows: number;
      }>(`/api/curriculum/terms/${targetTerm}/import-csv`, {
        method: 'POST',
        body: JSON.stringify({ csv: csvText, replace_existing: replaceExisting }),
      });
      setResultMsg(
        `${res.imported_topics} konu içe aktarıldı (${res.created_courses} yeni ders oluşturuldu, ${res.skipped_rows} satır atlandı).`
      );
      window.dispatchEvent(new Event('gelengi:syllabus-updated'));
      onImported();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'İçe aktarma başarısız.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <FileSpreadsheet className="h-4 w-4 text-clinic-teal" />
          CSV Ders Programı İçe Aktar
        </div>
        <a
          href="/api/curriculum/csv-template"
          className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
        >
          <Download className="h-3.5 w-3.5" />
          Örnek CSV İndir
        </a>
      </div>

      <p className="text-xs text-stone-500">
        Başlıklar: <code>week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield</code>
      </p>

      {allowTermSwitch && (
        <select
          value={termId}
          onChange={(e) => setTermId(Number(e.target.value))}
          className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
        >
          {terms.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-stone-100 px-3 py-2 font-semibold hover:bg-stone-200 dark:bg-stone-800">
          <Upload className="h-3.5 w-3.5 text-clinic-teal" />
          <span>.csv Dosyası Seç</span>
          <input type="file" accept=".csv,text/csv" onChange={handleFile} className="hidden" />
        </label>

        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(e) => setReplaceExisting(e.target.checked)}
          />
          <span>Mevcut ders programını temizleyip baştan yükle</span>
        </label>
      </div>

      <textarea
        required
        rows={6}
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
        placeholder="Veya CSV içeriğini doğrudan buraya yapıştır..."
        className="w-full rounded-xl border border-stone-300 bg-white p-3 font-mono text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
      />

      {resultMsg && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/40">
          {resultMsg}
        </p>
      )}
      {errMsg && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-950/40">
          {errMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !csvText.trim()}
        className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        {loading ? 'İçe Aktarılıyor...' : 'Ders Programını İçe Aktar'}
      </button>
    </form>
  );
};
