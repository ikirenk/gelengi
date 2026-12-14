/**
 * Tüm konuların özet ses dosyalarını önceden üretip data/tts-cache/ içine yazar.
 *
 * Zayıf sunucuyu yormamak için yerel güçlü bir bilgisayarda çalıştırıp
 * oluşan data/tts-cache/ klasörünü sunucuya kopyalamak (rsync) için kullanılabilir.
 *
 * Kullanım:
 *   npx --prefix backend tsx backend/src/scripts/pregenerateTts.ts
 *   npx --prefix backend tsx backend/src/scripts/pregenerateTts.ts --term-id=1 --section=ozet --limit=20
 */

import { loadConfig } from '../config.js';
import { openDatabase } from '../db/connection.js';
import { extractSectionMarkdown } from '../modules/tts/index.js';
import { TtsService } from '../modules/tts/service.js';
import { splitMarkdownIntoBlocks } from '../modules/tts/textNormalizer.js';

type NoteSection = 'ozet' | 'super' | 'sozlu';

interface TopicRow {
  id: number;
  title: string;
  summary: string;
  super_summary: string;
  oral_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
  term_kind: 'donem' | 'staj';
}

function parseArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function waitForJob(ttsService: TtsService, cacheKey: string): Promise<void> {
  while (true) {
    const snap = ttsService.getJobSnapshot(cacheKey);
    if (!snap || snap.status === 'ready') return;
    if (snap.status === 'failed') {
      throw new Error(snap.error || 'Sentez başarısız oldu.');
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function main() {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const ttsService = new TtsService(config);

  const status = ttsService.detectModelStatus();
  if (!status.enabled || !status.ready) {
    console.error(`TTS hazır değil: ${status.message}`);
    if (status.setupHint) console.error(`Kurulum: ${status.setupHint}`);
    process.exit(1);
  }

  const termIdArg = parseArg('term-id');
  const sectionArg = parseArg('section') as NoteSection | undefined;
  const limitArg = parseArg('limit');

  const params: unknown[] = [];
  let whereSql = '';
  if (termIdArg && Number(termIdArg) > 0) {
    whereSql = 'WHERE c.term_id = ?';
    params.push(Number(termIdArg));
  }
  const limitSql = limitArg && Number(limitArg) > 0 ? `LIMIT ${Number(limitArg)}` : '';

  const topics = db
    .prepare(
      `
      SELECT t.id, t.title, t.summary, t.super_summary, t.oral_summary, t.oral_super_summary, t.high_yield_traps, tm.kind AS term_kind
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      JOIN terms tm ON tm.id = c.term_id
      ${whereSql}
      ORDER BY t.id ASC
      ${limitSql}
    `
    )
    .all(...params) as TopicRow[];

  const sections: NoteSection[] = sectionArg ? [sectionArg] : ['ozet', 'super', 'sozlu'];
  let generated = 0;
  let skippedCache = 0;
  let skippedEmpty = 0;
  let failed = 0;

  console.log(`TTS ön-üretim başlıyor (${status.engine}: ${status.modelName}, format: ${status.ext})...`);
  console.log(`Toplam konu: ${topics.length}`);

  for (const topic of topics) {
    for (const section of sections) {
      if (section === 'sozlu' && topic.term_kind !== 'staj') continue;
      const md = extractSectionMarkdown(topic, section);
      const blocks = splitMarkdownIntoBlocks(md);
      const totalChunks = blocks.reduce((acc, b) => acc + b.chunks.length, 0);
      if (blocks.length === 0 || totalChunks === 0) {
        skippedEmpty += 1;
        continue;
      }

      const cacheKey = ttsService.buildCacheKey(blocks, status);
      if (ttsService.getCachedFile(cacheKey, status.ext)) {
        skippedCache += 1;
        continue;
      }

      try {
        const job = ttsService.enqueueSynthesis(cacheKey, blocks, 'background', status);
        if (job.status !== 'ready') {
          await waitForJob(ttsService, cacheKey);
        }
        generated += 1;
        console.log(`[OK] #${topic.id} (${section}) - ${topic.title} (${totalChunks} parça)`);
      } catch (err) {
        failed += 1;
        console.error(
          `[HATA] #${topic.id} (${section}) - ${topic.title}:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  ttsService.dispose();
  db.close();
  console.log(
    `Tamamlandı -> Yeni üretilen: ${generated}, Önbellekte zaten var: ${skippedCache}, Boş bölüm: ${skippedEmpty}, Hata: ${failed}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
