import { Router } from 'express';
import type { ModuleContext } from '../../types.js';

export function createHighYieldRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const termId = req.query.termId ? Number(req.query.termId) : null;
    const whereTerm = termId && !Number.isNaN(termId) ? 'AND c.term_id = ?' : '';
    const params = termId && !Number.isNaN(termId) ? [termId] : [];

    const topics = db
      .prepare(
        `
        SELECT
          t.id,
          t.title,
          t.super_summary,
          t.oral_super_summary,
          t.high_yield_traps,
          t.week_number,
          c.name AS course_name,
          c.color AS course_color,
          tm.id AS term_id,
          tm.name AS term_name,
          tm.kind AS term_kind
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        WHERE t.is_high_yield = 1 ${whereTerm}
        ORDER BY tm.sort_order ASC, t.week_number ASC, t.schedule_order ASC
      `
      )
      .all(...params);

    const cardWhere = termId && !Number.isNaN(termId) ? 'AND d.term_id = ?' : '';
    const cards = db
      .prepare(
        `
        SELECT
          f.id,
          f.front,
          f.back,
          f.explanation,
          f.answer_status,
          f.source_type,
          f.exam_year,
          d.name AS deck_name
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        WHERE f.is_high_yield = 1 ${cardWhere}
        ORDER BY f.id ASC
        LIMIT 50
      `
      )
      .all(...params);

    res.json({ topics, flashcards: cards });
  });

  return router;
}
