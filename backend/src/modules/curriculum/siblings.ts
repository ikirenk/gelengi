import type { ModuleContext } from '../../types.js';

const PART_SUFFIX_RE = /\s*[-–—]\s*(1|2|3|4|III|II|I)$/i;

const STATUS_PRIORITY: Record<string, number> = {
  not_started: 0,
  studying: 1,
  needs_review: 2,
  completed: 3,
};

export function stripTopicPartSuffix(title: string): string {
  return title
    .replace(PART_SUFFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function extractTopicPartRank(title: string): number {
  const m = title.trim().match(PART_SUFFIX_RE);
  if (!m) return 99;
  const token = m[1].toLowerCase();
  if (token === '1' || token === 'i') return 1;
  if (token === '2' || token === 'ii') return 2;
  if (token === '3' || token === 'iii') return 3;
  if (token === '4') return 4;
  return 99;
}

export function pickHighestTopicStatus(statuses: string[]): string {
  let best = 'not_started';
  let bestRank = -1;
  for (const s of statuses) {
    const rank = STATUS_PRIORITY[s] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = s;
    }
  }
  return best;
}

export function getSiblingGroup(
  db: ModuleContext['db'],
  topicId: number
): { canonicalId: number; siblingIds: number[] } {
  const base = db
    .prepare(
      `
      SELECT t.id, t.title, c.term_id
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE t.id = ?
    `
    )
    .get(topicId) as { id: number; title: string; term_id: number } | undefined;

  if (!base) {
    return { canonicalId: topicId, siblingIds: [topicId] };
  }

  const baseKey = stripTopicPartSuffix(base.title);
  const termTopics = db
    .prepare(
      `
      SELECT t.id, t.title
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE c.term_id = ?
    `
    )
    .all(base.term_id) as Array<{ id: number; title: string }>;

  const matches = termTopics
    .filter((tp) => stripTopicPartSuffix(tp.title) === baseKey)
    .sort((a, b) => {
      const rankDiff = extractTopicPartRank(a.title) - extractTopicPartRank(b.title);
      return rankDiff !== 0 ? rankDiff : a.id - b.id;
    });

  if (matches.length === 0) {
    return { canonicalId: topicId, siblingIds: [topicId] };
  }

  return {
    canonicalId: matches[0].id,
    siblingIds: matches.map((m) => m.id),
  };
}

export function expandSiblingTopicIds(db: ModuleContext['db'], baseTopicIds: number[]): number[] {
  if (baseTopicIds.length === 0) return [];
  const placeholders = baseTopicIds.map(() => '?').join(',');
  const baseTopics = db
    .prepare(
      `
      SELECT t.id, t.title, c.term_id
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE t.id IN (${placeholders})
    `
    )
    .all(...baseTopicIds) as Array<{ id: number; title: string; term_id: number }>;

  if (baseTopics.length === 0) return baseTopicIds;

  const termIds = Array.from(new Set(baseTopics.map((t) => t.term_id)));
  const baseKeys = new Set(baseTopics.map((t) => stripTopicPartSuffix(t.title)));

  const termPlaceholders = termIds.map(() => '?').join(',');
  const termTopics = db
    .prepare(
      `
      SELECT t.id, t.title
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE c.term_id IN (${termPlaceholders})
    `
    )
    .all(...termIds) as Array<{ id: number; title: string }>;

  const expanded = new Set<number>(baseTopicIds);
  for (const tp of termTopics) {
    if (baseKeys.has(stripTopicPartSuffix(tp.title))) {
      expanded.add(tp.id);
    }
  }
  return Array.from(expanded);
}

export function annotateSyllabusSiblings<
  T extends { id: number; title: string; progress_status: string }
>(
  topics: T[],
  allTermTopics?: Array<{ id: number; title: string; progress_status: string }>
): Array<T & { canonical_topic_id: number; sibling_topic_ids: number[] }> {
  const source = allTermTopics ?? topics;
  const groups = new Map<string, Array<{ id: number; title: string; progress_status: string }>>();

  for (const t of source) {
    const key = stripTopicPartSuffix(t.title);
    const list = groups.get(key) || [];
    list.push(t);
    groups.set(key, list);
  }

  const metaById = new Map<
    number,
    { canonical_topic_id: number; sibling_topic_ids: number[]; synced_status: string }
  >();

  for (const group of groups.values()) {
    if (group.length <= 1) {
      const single = group[0];
      metaById.set(single.id, {
        canonical_topic_id: single.id,
        sibling_topic_ids: [single.id],
        synced_status: single.progress_status,
      });
      continue;
    }

    const sorted = [...group].sort((a, b) => {
      const rankDiff = extractTopicPartRank(a.title) - extractTopicPartRank(b.title);
      return rankDiff !== 0 ? rankDiff : a.id - b.id;
    });
    const canonicalId = sorted[0].id;
    const siblingIds = sorted.map((m) => m.id);
    const syncedStatus = pickHighestTopicStatus(sorted.map((m) => m.progress_status));

    for (const item of sorted) {
      metaById.set(item.id, {
        canonical_topic_id: canonicalId,
        sibling_topic_ids: siblingIds,
        synced_status: syncedStatus,
      });
    }
  }

  return topics.map((t) => {
    const meta = metaById.get(t.id);
    if (!meta) {
      return {
        ...t,
        canonical_topic_id: t.id,
        sibling_topic_ids: [t.id],
      };
    }
    return {
      ...t,
      progress_status: meta.synced_status,
      canonical_topic_id: meta.canonical_topic_id,
      sibling_topic_ids: meta.sibling_topic_ids,
    };
  });
}
