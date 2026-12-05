import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { parseExamPeriod } from '../../utils/examPeriod.js';

export interface ParsedApkgCard {
  front: string;
  back: string;
  explanation: string;
  ankiDeckName: string;
  courseHint: string;
  topicHint: string;
  exam_period: string;
  similar_to_period: string;
  tags: string;
}

function cleanAnkiHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const COURSE_SEGMENT_MAP: Record<string, string> = {
  genel_cerrahi: 'Genel Cerrahi',
  cocuk_cerrahisi: 'Çocuk Cerrahisi',
  çocuk_cerrahisi: 'Çocuk Cerrahisi',
  plastik_cerrahi: 'Plastik ve Rekonstrüktif Cerrahi',
};

function mapCourseSegment(rawSeg: string): string {
  const key = rawSeg.trim().toLowerCase();
  return COURSE_SEGMENT_MAP[key] || '';
}

function extractCourseAndTopic(curDeckName: string, tags: string): { courseHint: string; topicHint: string } {
  const tagList = tags.split(/\s+/).filter(Boolean);
  let courseHint = '';
  let topicHint = '';

  // 1. Öncelik: hiyerarşik etiket (ör. Donem4::GenelCerrahi::Genel_Cerrahi::Akut_Apandisit)
  for (const tag of tagList) {
    if (!tag.includes('::')) continue;
    const segs = tag.split('::').map((s) => s.trim()).filter(Boolean);
    for (const seg of segs) {
      const mapped = mapCourseSegment(seg);
      if (mapped && !courseHint) courseHint = mapped;
    }
    const last = segs[segs.length - 1] || '';
    if (
      last &&
      !/^(Donem\d+|GenelCerrahi|Genel_Cerrahi|Çocuk_Cerrahisi|Plastik_Cerrahi)$/i.test(last) &&
      !/^\d{2}-\d{2}/.test(last)
    ) {
      topicHint = last.replace(/_/g, ' ');
    }
  }

  // 2. Filtered Deck adı varsa eksik kalan branş/konu bilgisini doldur
  const cleanDeck = curDeckName.replace(/\s*Filtered Deck$/i, '').trim();
  if (cleanDeck) {
    const deckSegs = cleanDeck.split('::').map((s) => s.trim()).filter(Boolean);
    for (const seg of deckSegs) {
      const mapped = mapCourseSegment(seg);
      if (mapped && !courseHint) courseHint = mapped;
    }
    if (!topicHint) {
      const last = deckSegs[deckSegs.length - 1] || '';
      if (
        last &&
        !/^(Donem\d+|GenelCerrahi|Genel_Cerrahi|Çocuk_Cerrahisi|Plastik_Cerrahi)$/i.test(last) &&
        !/^\d{2}-\d{2}/.test(last)
      ) {
        topicHint = last.replace(/_/g, ' ');
      }
    }
  }

  // 3. Tek parçalı düz etiket yedeği (ör. Akut_Apandisit)
  if (!topicHint) {
    for (let i = tagList.length - 1; i >= 0; i--) {
      const seg = tagList[i].trim();
      if (!seg || /^(Donem\d+|GenelCerrahi|Genel_Cerrahi|Çocuk_Cerrahisi|Plastik_Cerrahi|Bağımsız_Öğrenme)$/i.test(seg)) {
        continue;
      }
      if (/^\d{2}-\d{2}/.test(seg)) continue;
      topicHint = seg.replace(/_/g, ' ');
      break;
    }
  }

  return { courseHint, topicHint };
}

export function extractApkgCards(apkgFilePath: string, workDir: string): ParsedApkgCard[] {
  execFileSync('unzip', ['-q', '-o', apkgFilePath, '-d', workDir]);

  let sqlitePath = '';
  const anki21b = path.join(workDir, 'collection.anki21b');
  const anki21 = path.join(workDir, 'collection.anki21');
  const anki2 = path.join(workDir, 'collection.anki2');

  if (fs.existsSync(anki21b)) {
    const out = path.join(workDir, 'collection.decompressed.sqlite');
    execFileSync('zstd', ['-d', '-f', anki21b, '-o', out]);
    sqlitePath = out;
  } else if (fs.existsSync(anki21)) {
    sqlitePath = anki21;
  } else if (fs.existsSync(anki2)) {
    sqlitePath = anki2;
  } else {
    throw new Error('Geçerli bir Anki koleksiyon dosyası (.anki2 / .anki21 / .anki21b) bulunamadı.');
  }

  const ankiDb = new Database(sqlitePath, { readonly: true });
  try {
    const deckMap = new Map<number, string>();

    const hasDecksTable = ankiDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='decks'")
      .get();

    if (hasDecksTable) {
      const deckRows = ankiDb.prepare('SELECT id, name FROM decks').all() as Array<{
        id: number;
        name: string;
      }>;
      for (const d of deckRows) {
        deckMap.set(Number(d.id), d.name.replace(/\x1f/g, '::'));
      }
    } else {
      const colRow = ankiDb.prepare('SELECT decks FROM col LIMIT 1').get() as
        | { decks?: string }
        | undefined;
      if (colRow?.decks) {
        const parsed = JSON.parse(colRow.decks) as Record<string, { name?: string }>;
        for (const [idStr, info] of Object.entries(parsed)) {
          if (info?.name) deckMap.set(Number(idStr), info.name);
        }
      }
    }

    const cardCols = ankiDb.prepare('PRAGMA table_info(cards)').all() as Array<{ name: string }>;
    const hasOdid = cardCols.some((c) => c.name === 'odid');
    const selectSql = hasOdid
      ? 'SELECT COALESCE(NULLIF(c.odid, 0), c.did) AS orig_did, c.did AS cur_did, n.flds AS flds, n.tags AS tags FROM cards c JOIN notes n ON n.id = c.nid'
      : 'SELECT c.did AS orig_did, c.did AS cur_did, n.flds AS flds, n.tags AS tags FROM cards c JOIN notes n ON n.id = c.nid';

    const rows = ankiDb.prepare(selectSql).all() as Array<{
      orig_did: number;
      cur_did: number;
      flds: string;
      tags: string;
    }>;

    const result: ParsedApkgCard[] = [];
    for (const r of rows) {
      const fields = r.flds.split('\x1f').map(cleanAnkiHtml);
      const front = fields[0] || '';
      const back = fields[1] || '';
      const explanation = fields.slice(2).filter(Boolean).join('\n');
      if (!front || !back) continue;
      if (front === 'Soru' && back === 'Cevap') continue;

      const origDeckName = deckMap.get(Number(r.orig_did)) || '';
      const curDeckName = deckMap.get(Number(r.cur_did)) || '';
      let parsedPeriod = parseExamPeriod(origDeckName);
      if (!parsedPeriod.exam_period && !parsedPeriod.similar_to_period) {
        parsedPeriod = parseExamPeriod(curDeckName);
      }
      if (!parsedPeriod.exam_period && !parsedPeriod.similar_to_period && r.tags) {
        parsedPeriod = parseExamPeriod(r.tags);
      }

      const { courseHint, topicHint } = extractCourseAndTopic(curDeckName, r.tags || '');

      result.push({
        front: front.slice(0, 2000),
        back: back.slice(0, 2000),
        explanation: explanation.slice(0, 3000),
        ankiDeckName: origDeckName || curDeckName,
        courseHint,
        topicHint,
        exam_period: parsedPeriod.exam_period,
        similar_to_period: parsedPeriod.similar_to_period,
        tags: r.tags || '',
      });
    }

    return result;
  } finally {
    ankiDb.close();
  }
}
