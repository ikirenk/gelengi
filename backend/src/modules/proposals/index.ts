import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';

const createProposalSchema = z.object({
  target_type: z.enum([
    'topic_summary',
    'topic_super_summary',
    'oral_summary',
    'oral_super_summary',
    'oral_question_add',
    'oral_question_edit',
  ]),
  target_id: z.number().int().positive().nullable().optional(),
  term_id: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
  reason: z.string().trim().max(500).optional(),
  proposer_label: z.string().trim().max(40).optional(),
});

const reviewProposalSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  review_note: z.string().trim().max(500).optional(),
});

export function createProposalsRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const termId = req.query.term_id ? Number(req.query.term_id) : undefined;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (status) {
      clauses.push('cr.status = ?');
      params.push(status);
    }
    if (termId && !Number.isNaN(termId)) {
      clauses.push('cr.term_id = ?');
      params.push(termId);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `
        SELECT
          cr.*,
          t.name AS term_name,
          u.username AS reviewer_username
        FROM change_requests cr
        JOIN terms t ON t.id = cr.term_id
        LEFT JOIN users u ON u.id = cr.reviewed_by
        ${where}
        ORDER BY cr.created_at DESC, cr.id DESC
        LIMIT 200
      `
      )
      .all(...params);

    res.json({ proposals: rows });
  });

  router.post('/', (req, res) => {
    const parsed = createProposalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz talep verisi.' });
    }

    const { target_type, target_id, term_id, payload, reason, proposer_label } = parsed.data;
    const term = db.prepare('SELECT id, kind FROM terms WHERE id = ?').get(term_id) as
      | { id: number; kind: string }
      | undefined;
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }
    if (
      ['oral_summary', 'oral_super_summary', 'oral_question_add', 'oral_question_edit'].includes(target_type) &&
      term.kind !== 'staj'
    ) {
      return res.status(400).json({ error: 'Sözlü bölümü yalnızca stajlar için aktiftir.' });
    }

    const label = req.user ? req.user.username : proposer_label?.trim() || 'Anonim';

    const info = db
      .prepare(
        `
        INSERT INTO change_requests (
          target_type, target_id, term_id, payload_json, reason, proposer_id, proposer_label, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
      `
      )
      .run(
        target_type,
        target_id ?? null,
        term_id,
        JSON.stringify(payload),
        reason ?? '',
        req.user?.id ?? null,
        label
      );

    const proposalId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'proposal.created',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: target_type,
      targetId: target_id ?? proposalId,
      meta: { term_id, proposal_id: proposalId },
    });

    const created = db.prepare('SELECT * FROM change_requests WHERE id = ?').get(proposalId);
    res.status(201).json({ proposal: created });
  });

  router.post('/:id/review', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const parsed = reviewProposalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz inceleme kararı.' });
    }

    const proposal = db.prepare('SELECT * FROM change_requests WHERE id = ?').get(id) as
      | {
          id: number;
          target_type: string;
          target_id: number | null;
          term_id: number;
          payload_json: string;
          status: string;
        }
      | undefined;

    if (!proposal) {
      return res.status(404).json({ error: 'Değişiklik talebi bulunamadı.' });
    }
    if (proposal.status !== 'pending') {
      return res.status(409).json({ error: 'Bu talep zaten sonuçlandırılmış.' });
    }
    if (!hasTermRole(req.user, proposal.term_id, ['moderator'])) {
      return res.status(403).json({ error: 'Onay yetkisi yalnız bu dönemin moderatörüne veya yöneticiye aittir.' });
    }

    const { decision, review_note } = parsed.data;
    const payload = JSON.parse(proposal.payload_json) as Record<string, unknown>;

    const applyTx = db.transaction(() => {
      if (decision === 'approved') {
        const text = typeof payload.content === 'string' ? payload.content : '';
        if (proposal.target_type === 'topic_summary' && proposal.target_id) {
          db.prepare("UPDATE topics SET summary = ?, updated_at = datetime('now') WHERE id = ?").run(
            text,
            proposal.target_id
          );
        } else if (proposal.target_type === 'topic_super_summary' && proposal.target_id) {
          db.prepare("UPDATE topics SET super_summary = ?, updated_at = datetime('now') WHERE id = ?").run(
            text,
            proposal.target_id
          );
        } else if (proposal.target_type === 'oral_summary' && proposal.target_id) {
          db.prepare("UPDATE topics SET oral_summary = ?, updated_at = datetime('now') WHERE id = ?").run(
            text,
            proposal.target_id
          );
        } else if (proposal.target_type === 'oral_super_summary' && proposal.target_id) {
          db.prepare("UPDATE topics SET oral_super_summary = ?, updated_at = datetime('now') WHERE id = ?").run(
            text,
            proposal.target_id
          );
        } else if (proposal.target_type === 'oral_question_add') {
          db.prepare(
            `
            INSERT INTO oral_questions (
              term_id, course_id, topic_id, prompt, follow_up, expected_points_json, model_answer, difficulty, is_high_yield
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
          ).run(
            proposal.term_id,
            typeof payload.course_id === 'number' ? payload.course_id : null,
            typeof payload.topic_id === 'number' ? payload.topic_id : null,
            String(payload.prompt || ''),
            String(payload.follow_up || ''),
            JSON.stringify(Array.isArray(payload.expected_points) ? payload.expected_points : []),
            String(payload.model_answer || ''),
            payload.difficulty === 'kolay' || payload.difficulty === 'zor' ? payload.difficulty : 'orta',
            payload.is_high_yield ? 1 : 0
          );
        } else if (proposal.target_type === 'oral_question_edit' && proposal.target_id) {
          db.prepare(
            `
            UPDATE oral_questions
            SET
              prompt = COALESCE(?, prompt),
              follow_up = COALESCE(?, follow_up),
              expected_points_json = COALESCE(?, expected_points_json),
              model_answer = COALESCE(?, model_answer),
              difficulty = COALESCE(?, difficulty)
            WHERE id = ?
          `
          ).run(
            typeof payload.prompt === 'string' ? payload.prompt : null,
            typeof payload.follow_up === 'string' ? payload.follow_up : null,
            Array.isArray(payload.expected_points) ? JSON.stringify(payload.expected_points) : null,
            typeof payload.model_answer === 'string' ? payload.model_answer : null,
            payload.difficulty === 'kolay' || payload.difficulty === 'orta' || payload.difficulty === 'zor'
              ? payload.difficulty
              : null,
            proposal.target_id
          );
        }
      }

      db.prepare(
        `
        UPDATE change_requests
        SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = datetime('now')
        WHERE id = ?
      `
      ).run(decision, req.user!.id, review_note ?? '', id);
    });

    applyTx();

    logAudit(db, {
      action: `proposal.${decision}`,
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: proposal.target_type,
      targetId: proposal.target_id ?? proposal.id,
      meta: { proposal_id: id },
    });

    const updated = db.prepare('SELECT * FROM change_requests WHERE id = ?').get(id);
    res.json({ proposal: updated });
  });

  return router;
}
