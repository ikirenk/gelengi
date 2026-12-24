import type Database from 'better-sqlite3';

interface CourseAbbrCacheEntry {
  fingerprint: string;
  courseMap: Record<string, string>;
  byTopic: Map<number, Record<string, string>>;
}

const courseAbbrCache = new Map<number, CourseAbbrCacheEntry>();
const MAX_CACHE_ENTRIES = 120;

const GLOSSARY_HEADING_RE = /^#{1,6}\s+.*kısaltma.*$/im;
const NEXT_HEADING_RE = /^#{1,6}\s+/m;
const GLOSSARY_LINE_RE = /^[-*•]\s+\*\*([^*:]+?)\s*:?\*\*\s*:?\s*(.+)$/;

function cleanDefinition(raw: string): string {
  return raw
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandKeyAliases(rawKey: string): string[] {
  const cleaned = rawKey.replace(/[:\s]+$/g, '').trim();
  if (!cleaned) return [];

  // "MR / MRI" veya "BRCA / BRCA1 / BRCA2" gibi boşluklu taksim içeren başlıkları ayrı anahtarlara böl
  const parts = cleaned.includes(' / ') ? cleaned.split(/\s+\/\s+/) : [cleaned];
  const keys: string[] = [];

  for (const p of parts) {
    const k = p.trim();
    if (!k) continue;
    if (k.startsWith('-')) continue;
    if (k.length < 2) continue;
    if (/^\d+$/.test(k)) continue;
    keys.push(k);
  }

  return keys;
}

export function extractAbbreviationsFromMarkdown(markdown: string): Record<string, string> {
  if (!markdown) return {};
  const match = GLOSSARY_HEADING_RE.exec(markdown);
  if (!match) return {};

  let tail = markdown.slice(match.index + match[0].length);
  const nextHeading = NEXT_HEADING_RE.exec(tail);
  if (nextHeading) {
    tail = tail.slice(0, nextHeading.index);
  }

  const map: Record<string, string> = {};
  for (const rawLine of tail.split('\n')) {
    const line = rawLine.trim();
    if (!line || line === '---') continue;
    const lm = GLOSSARY_LINE_RE.exec(line);
    if (!lm) continue;
    const def = cleanDefinition(lm[2]);
    if (!def) continue;
    const keys = expandKeyAliases(lm[1]);
    for (const key of keys) {
      if (!map[key]) {
        map[key] = def;
      }
    }
  }

  return map;
}

export function clearCourseAbbreviationsCache(): void {
  courseAbbrCache.clear();
}

export function getCourseAbbreviations(
  db: Database.Database,
  courseId: number,
  currentTopicId?: number
): Record<string, string> {
  if (!Number.isInteger(courseId) || courseId <= 0) return {};

  const fpRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS max_u FROM topics WHERE course_id = ?"
    )
    .get(courseId) as { cnt: number; max_u: string } | undefined;

  const fingerprint = `${fpRow?.cnt ?? 0}|${fpRow?.max_u ?? ''}`;
  let cached = courseAbbrCache.get(courseId);

  if (!cached || cached.fingerprint !== fingerprint) {
    const rows = db
      .prepare(
        'SELECT id, oral_summary FROM topics WHERE course_id = ? AND length(oral_summary) > 10 ORDER BY id ASC'
      )
      .all(courseId) as Array<{ id: number; oral_summary: string }>;

    const courseMap: Record<string, string> = {};
    const byTopic = new Map<number, Record<string, string>>();

    for (const row of rows) {
      const topicMap = extractAbbreviationsFromMarkdown(row.oral_summary);
      if (Object.keys(topicMap).length === 0) continue;
      byTopic.set(row.id, topicMap);
      for (const [k, v] of Object.entries(topicMap)) {
        if (!courseMap[k]) {
          courseMap[k] = v;
        }
      }
    }

    if (courseAbbrCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = courseAbbrCache.keys().next().value;
      if (oldestKey !== undefined) courseAbbrCache.delete(oldestKey);
    }

    cached = { fingerprint, courseMap, byTopic };
    courseAbbrCache.set(courseId, cached);
  }

  const currentMap = currentTopicId ? cached.byTopic.get(currentTopicId) : undefined;
  if (currentMap && Object.keys(currentMap).length > 0) {
    return { ...cached.courseMap, ...currentMap };
  }
  return { ...cached.courseMap };
}
