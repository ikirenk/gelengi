import React, { useRef, useState } from 'react';
import { Download, FileJson, FileText, Upload, X } from 'lucide-react';
import { apiFetch } from '../api';
import {
  getAnonBookmarks,
  getAnonMistakes,
  getAnonOralSm2Map,
  getAnonSm2Map,
  getAnonTopicProgress,
} from '../storage';
import type { MistakeItem, User, UserBackupPayload } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const BackupExportModal: React.FC<Props> = ({ open, onClose, user }) => {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const today = new Date().toISOString().slice(0, 10);

  const buildLocalAnonBackup = (): UserBackupPayload => {
    const personalNotes: UserBackupPayload['personal_notes'] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('gelengi_personal_note_')) continue;
      const topicId = Number(k.replace('gelengi_personal_note_', ''));
      if (!topicId) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) || '{}') as {
          text_note?: string;
          board?: unknown;
          strokes?: unknown;
          canvas_height?: number;
        };
        personalNotes.push({
          topic_id: topicId,
          text_note: parsed.text_note || '',
          strokes_json: JSON.stringify(parsed.board || parsed.strokes || []),
          canvas_height: parsed.canvas_height || 420,
        });
      } catch {
        // ignore
      }
    }
    const prog = getAnonTopicProgress();
    const bm = getAnonBookmarks();
    const mistakes = getAnonMistakes();
    const flash = getAnonSm2Map();
    const oral = getAnonOralSm2Map();
    return {
      version: 1,
      exported_at: new Date().toISOString(),
      username: 'anonim',
      personal_notes: personalNotes,
      topic_progress: Object.entries(prog).map(([tid, status]) => ({
        topic_id: Number(tid),
        status,
      })),
      bookmarks: [
        ...bm.topic.map((id) => ({ item_type: 'topic' as const, item_id: id })),
        ...bm.flashcard.map((id) => ({ item_type: 'flashcard' as const, item_id: id })),
        ...bm.oral.map((id) => ({ item_type: 'oral' as const, item_id: id })),
      ],
      mistakes: mistakes.map((m) => ({
        item_type: m.item_type,
        item_id: m.item_id,
        wrong_count: m.wrong_count,
        reason_note: m.reason_note,
        resolved: m.resolved,
      })),
      flashcard_reviews: Object.entries(flash).map(([id, st]) => ({
        flashcard_id: Number(id),
        ...st,
      })),
      oral_reviews: Object.entries(oral).map(([id, st]) => ({
        oral_question_id: Number(id),
        ...st,
      })),
    };
  };

  const handleJsonExport = async () => {
    setBusy(true);
    setStatusMsg('');
    try {
      const data = user
        ? await apiFetch<UserBackupPayload>('/api/notes/export')
        : buildLocalAnonBackup();
      downloadBlob(
        `gelengi-yedek-${today}.json`,
        JSON.stringify(data, null, 2),
        'application/json;charset=utf-8'
      );
      setStatusMsg(
        `JSON yedek indirildi (${data.personal_notes.length} konu notu, ${data.flashcard_reviews.length} kart tekrarı, ${data.mistakes.length} hata kaydı).`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Yedek alınamadı.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkdownExport = async () => {
    setBusy(true);
    setStatusMsg('');
    try {
      const data = user
        ? await apiFetch<UserBackupPayload>('/api/notes/export')
        : buildLocalAnonBackup();

      let mistakesList: MistakeItem[] = [];
      if (user) {
        const mRes = await apiFetch<{ mistakes: MistakeItem[] }>(
          '/api/notes/mistakes?includeResolved=1'
        );
        mistakesList = mRes.mistakes;
      } else {
        mistakesList = getAnonMistakes().map((m) => ({ ...m, id: m.key }));
      }

      const lines: string[] = [
        `# Gelengi Kişisel Çalışma Notlarım (${today})`,
        `- Kullanıcı: @${data.username}`,
        `- Okunan Konu Sayısı: ${data.topic_progress.filter((p) => p.status === 'completed').length}`,
        `- Favori Sayısı: ${data.bookmarks.length}`,
        '',
        '## Kişisel Konu Notları',
        '',
      ];

      if (data.personal_notes.length === 0) {
        lines.push('_Henüz kişisel klavye notu bulunmuyor._', '');
      } else {
        for (const n of data.personal_notes) {
          lines.push(`### ${n.topic_title || `Konu #${n.topic_id}`}`);
          lines.push(n.text_note?.trim() ? n.text_note.trim() : '_Yalnızca çizim/fosforlu katmanı kayıtlı._');
          lines.push('');
        }
      }

      lines.push('## Hata Defteri & İpuçlarım', '');
      if (mistakesList.length === 0) {
        lines.push('_Hata defteri boş._', '');
      } else {
        for (const m of mistakesList) {
          lines.push(`### [${m.item_type === 'oral' ? 'Sözlü' : 'Kart'}] ${m.prompt}`);
          if (m.answer) lines.push(`- **Doğru Cevap:** ${m.answer}`);
          if (m.reason_note) lines.push(`- **Kişisel İpucum:** ${m.reason_note}`);
          lines.push(`- **Tekrar Sayısı:** ${m.wrong_count} · Durum: ${m.resolved ? 'Öğrenildi' : 'Bekliyor'}`);
          lines.push('');
        }
      }

      downloadBlob(
        `gelengi-notlarim-${today}.md`,
        lines.join('\n'),
        'text/markdown;charset=utf-8'
      );
      setStatusMsg('Obsidian/Notion uyumlu Markdown (.md) dosyan indirildi.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Markdown dışa aktarılamadı.');
    } finally {
      setBusy(false);
    }
  };

  const handleJsonImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatusMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<UserBackupPayload>;
      if (user) {
        const res = await apiFetch<{
          restored: {
            personal_notes: number;
            topic_progress: number;
            bookmarks: number;
            mistakes: number;
            flashcard_reviews: number;
            oral_reviews: number;
          };
        }>('/api/notes/import', {
          method: 'POST',
          body: JSON.stringify(parsed),
        });
        setStatusMsg(
          `Yedek yüklendi: ${res.restored.personal_notes} not, ${res.restored.topic_progress} ilerleme, ${res.restored.flashcard_reviews} kart, ${res.restored.mistakes} hata kaydı geri getirildi.`
        );
      } else {
        for (const n of parsed.personal_notes || []) {
          localStorage.setItem(
            `gelengi_personal_note_${n.topic_id}`,
            JSON.stringify({
              text_note: n.text_note || '',
              board: n.strokes_json ? JSON.parse(n.strokes_json) : [],
              canvas_height: n.canvas_height || 420,
            })
          );
        }
        setStatusMsg('Yerel tarayıcı notları geri yüklendi.');
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Yedek dosyası okunamadı.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <FileJson className="h-5 w-5 text-clinic-teal" />
            <div>
              <h2 className="text-base font-bold">Tam Yedekleme &amp; Dışa Aktarma</h2>
              <p className="text-[11px] text-stone-500">
                Çizimlerin, kişisel notların, hata defterin ve SM-2 istatistiklerin.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
          >
            <X className="h-4 w-4" />
            Kapat
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 p-3.5 dark:border-stone-700">
            <div>
              <div className="font-bold">JSON Tam Yedek İndir</div>
              <p className="text-[11px] text-stone-500">
                Çizimler, yapıştırılan görseller, ilerleme ve tekrar geçmişini tek dosyada yedekler.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleJsonExport}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-clinic-teal px-3 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              .JSON İndir
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 p-3.5 dark:border-stone-700">
            <div>
              <div className="font-bold">Markdown (.md) Dışa Aktar</div>
              <p className="text-[11px] text-stone-500">
                Obsidian ve Notion uyumlu yazılı notlar + hata defteri ipuçları çıktısı.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleMarkdownExport}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <FileText className="h-3.5 w-3.5 text-clinic-amber" />
              .MD İndir
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-stone-300 p-3.5 dark:border-stone-700">
            <div>
              <div className="font-bold">JSON Yedekten Geri Yükle</div>
              <p className="text-[11px] text-stone-500">
                Daha önce indirdiğin <code>gelengi-yedek-*.json</code> dosyasından verilerini geri yükle.
              </p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              onChange={handleJsonImportFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 font-semibold text-clinic-teal hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40"
            >
              <Upload className="h-3.5 w-3.5" />
              Dosya Seç
            </button>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 font-semibold text-clinic-teal dark:border-emerald-900 dark:bg-emerald-950/30">
              {statusMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
