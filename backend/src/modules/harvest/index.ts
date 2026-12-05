import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';

const createSessionSchema = z.object({
  term_id: z.number().int().positive(),
  title: z.string().trim().min(3).max(160),
  exam_date: z.string().trim().min(4).max(30),
});

const addQuestionSchema = z.object({
  topic_id: z.number().int().positive().nullable().optional(),
  stem: z.string().trim().min(5).max(3000),
  options: z.array(z.string().trim().max(500)).max(6).optional(),
  answer_hint: z.string().trim().max(1000).optional(),
  contributor_label: z.string().trim().max(40).optional(),
});

const promoteSchema = z.object({
  deck_id: z.number().int().positive().optional(),
  front: z.string().trim().min(3).max(2000).optional(),
  back: z.string().trim().min(1).max(2000).optional(),
  explanation: z.string().trim().max(3000).optional(),
  exam_year: z.number().int().min(1990).max(2100).nullable().optional(),
  is_high_yield: z.boolean().optional(),
});

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(words);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function createHarvestRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/sessions', (req, res) => {
    const termId = req.query.term_id ? Number(req.query.term_id) : null;
    const where = termId && !Number.isNaN(termId) ? 'WHERE es.term_id = ?' : '';
    const params = termId && !Number.isNaN(termId) ? [termId] : [];

    const sessions = db
      .prepare(
        `
        SELECT
          es.*,
          t.name AS term_name,
          COUNT(cq.id) AS question_count
        FROM exam_sessions es
        JOIN terms t ON t.id = es.term_id
        LEFT JOIN collected_questions cq ON cq.session_id = es.id
        ${where}
        GROUP BY es.id
        ORDER BY es.exam_date DESC, es.id DESC
      `
      )
      .all(...params);

    res.json({ sessions });
  });

  router.post('/sessions', (req, res) => {
    const parsed = createSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz oturum bilgisi.' });
    }
    const term = db.prepare('SELECT id FROM terms WHERE id = ?').get(parsed.data.term_id);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }

    const info = db
      .prepare('INSERT INTO exam_sessions (term_id, title, exam_date) VALUES (?, ?, ?)')
      .run(parsed.data.term_id, parsed.data.title, parsed.data.exam_date);

    const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ session });
  });

  router.get('/sessions/:id/questions', (req, res) => {
    const sessionId = Number(req.params.id);
    const session = db
      .prepare('SELECT es.*, t.name AS term_name FROM exam_sessions es JOIN terms t ON t.id = es.term_id WHERE es.id = ?')
      .get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Soru toplama oturumu bulunamadı.' });
    }

    const rows = db
      .prepare(
        `
        SELECT cq.*, tp.title AS topic_title
        FROM collected_questions cq
        LEFT JOIN topics tp ON tp.id = cq.topic_id
        WHERE cq.session_id = ?
        ORDER BY cq.id ASC
      `
      )
      .all(sessionId) as Array<
      Record<string, unknown> & { id: number; stem: string; options_json: string }
    >;

    const tokenized = rows.map((r) => ({
      row: {
        ...r,
        options: JSON.parse(r.options_json || '[]') as string[],
      },
      tokens: tokenize(r.stem),
    }));

    const clusters: Array<{ cluster_id: number; questions: Array<typeof tokenized[number]['row']> }> = [];
    const clusterTokens: Set<string>[] = [];

    for (const item of tokenized) {
      let matchedIdx = -1;
      for (let i = 0; i < clusterTokens.length; i++) {
        if (jaccard(item.tokens, clusterTokens[i]) >= 0.4) {
          matchedIdx = i;
          break;
        }
      }
      if (matchedIdx === -1) {
        clusters.push({ cluster_id: clusters.length + 1, questions: [item.row] });
        clusterTokens.push(item.tokens);
      } else {
        clusters[matchedIdx].questions.push(item.row);
      }
    }

    res.json({ session, clusters, total: rows.length });
  });

  router.post('/sessions/:id/questions', (req, res) => {
    const sessionId = Number(req.params.id);
    const session = db.prepare('SELECT id FROM exam_sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Oturum bulunamadı.' });
    }

    const parsed = addQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz soru metni.' });
    }

    const label = req.user
      ? req.user.username
      : parsed.data.contributor_label?.trim() || 'Anonim';

    const tokens = Array.from(tokenize(parsed.data.stem)).slice(0, 5).sort().join('-');

    const info = db
      .prepare(
        `
        INSERT INTO collected_questions (
          session_id, topic_id, stem, options_json, answer_hint, contributor_label, cluster_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        sessionId,
        parsed.data.topic_id ?? null,
        parsed.data.stem,
        JSON.stringify(parsed.data.options ?? []),
        parsed.data.answer_hint ?? '',
        label,
        tokens
      );

    logAudit(db, {
      action: 'harvest.question_added',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'collected_question',
      targetId: Number(info.lastInsertRowid),
    });

    const created = db.prepare('SELECT * FROM collected_questions WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ question: created });
  });

  router.post('/questions/:id/promote', requireAuth, (req, res) => {
    const questionId = Number(req.params.id);
    const parsed = promoteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz dönüştürme bilgisi.' });
    }

    const q = db
      .prepare(
        `
        SELECT cq.*, es.term_id, es.exam_date
        FROM collected_questions cq
        JOIN exam_sessions es ON es.id = cq.session_id
        WHERE cq.id = ?
      `
      )
      .get(questionId) as
      | {
          id: number;
          topic_id: number | null;
          stem: string;
          options_json: string;
          answer_hint: string;
          term_id: number;
          exam_date: string;
          status: string;
        }
      | undefined;

    if (!q) {
      return res.status(404).json({ error: 'Toplanan soru bulunamadı.' });
    }
    if (!hasTermRole(req.user, q.term_id, ['moderator', 'qa_checker'])) {
      return res.status(403).json({
        error: 'Flashcarda dönüştürme yetkisi yalnız bu dönemin moderatörüne ve kontrol ekibine aittir.',
      });
    }

    let deckId = parsed.data.deck_id;
    if (!deckId) {
      const existingDeck = db
        .prepare('SELECT id FROM decks WHERE term_id = ? ORDER BY id ASC LIMIT 1')
        .get(q.term_id) as { id: number } | undefined;
      if (existingDeck) {
        deckId = existingDeck.id;
      } else {
        const dInfo = db
          .prepare('INSERT INTO decks (term_id, name, description) VALUES (?, ?, ?)')
          .run(q.term_id, 'Toplanan Çıkmışlar', 'Sınav sonrası toplanıp dönüştürülen sorular');
        deckId = Number(dInfo.lastInsertRowid);
      }
    }

    const options = JSON.parse(q.options_json || '[]') as string[];
    const defaultFront =
      options.length > 0 ? `${q.stem}\nSeçenekler: ${options.join(' / ')}` : q.stem;
    const front = parsed.data.front || defaultFront;
    const back = parsed.data.back || q.answer_hint || 'Cevap kontrol ekibi incelemesi bekliyor';
    const examYear = parsed.data.exam_year ?? (Number(q.exam_date.slice(0, 4)) || null);

    let flashcardId = 0;
    const tx = db.transaction(() => {
      const fInfo = db
        .prepare(
          `
          INSERT INTO flashcards (
            deck_id, topic_id, front, back, explanation, source_type, exam_year, is_high_yield, answer_status, created_by
          ) VALUES (?, ?, ?, ?, ?, 'cikmis', ?, ?, 'unverified', ?)
        `
        )
        .run(
          deckId,
          q.topic_id ?? null,
          front,
          back,
          parsed.data.explanation ?? '',
          examYear,
          parsed.data.is_high_yield ? 1 : 0,
          req.user!.id
        );
      flashcardId = Number(fInfo.lastInsertRowid);

      db.prepare("UPDATE collected_questions SET status = 'promoted', promoted_flashcard_id = ? WHERE id = ?").run(
        flashcardId,
        q.id
      );
    });
    tx();

    logAudit(db, {
      action: 'harvest.promoted_to_flashcard',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'flashcard',
      targetId: flashcardId,
      meta: { collected_question_id: q.id },
    });

    const flashcard = db.prepare('SELECT * FROM flashcards WHERE id = ?').get(flashcardId);
    res.status(201).json({ flashcard, question_id: q.id });
  });

  return router;
}
