import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from './schema.js';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA_SQL);

  // Mevcut veritabanları için güvenli şema güncellemesi
  const termCols = db.prepare('PRAGMA table_info(terms)').all() as Array<{ name: string }>;
  if (!termCols.some((c) => c.name === 'exam_start_date')) {
    db.exec("ALTER TABLE terms ADD COLUMN exam_start_date TEXT NOT NULL DEFAULT ''");
  }
  if (!termCols.some((c) => c.name === 'exam_end_date')) {
    db.exec("ALTER TABLE terms ADD COLUMN exam_end_date TEXT NOT NULL DEFAULT ''");
  }
  db.exec(
    "UPDATE terms SET exam_start_date = '2026-12-30', exam_end_date = '2026-12-31' WHERE (code = 'D4-GC' OR LOWER(name) LIKE '%genel cerrahi%') AND exam_start_date = ''"
  );

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'selected_term_id')) {
    db.exec('ALTER TABLE users ADD COLUMN selected_term_id INTEGER REFERENCES terms(id) ON DELETE SET NULL');
  }
  if (!userCols.some((c) => c.name === 'is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }
  if (!userCols.some((c) => c.name === 'kvkk_accepted_at')) {
    db.exec("ALTER TABLE users ADD COLUMN kvkk_accepted_at TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }

  const topicCols = db.prepare('PRAGMA table_info(topics)').all() as Array<{ name: string }>;
  if (!topicCols.some((c) => c.name === 'lesson_date')) {
    db.exec("ALTER TABLE topics ADD COLUMN lesson_date TEXT NOT NULL DEFAULT ''");
  }
  if (!topicCols.some((c) => c.name === 'start_time')) {
    db.exec("ALTER TABLE topics ADD COLUMN start_time TEXT NOT NULL DEFAULT ''");
  }
  if (!topicCols.some((c) => c.name === 'end_time')) {
    db.exec("ALTER TABLE topics ADD COLUMN end_time TEXT NOT NULL DEFAULT ''");
  }
  if (!topicCols.some((c) => c.name === 'requires_qr')) {
    db.exec('ALTER TABLE topics ADD COLUMN requires_qr INTEGER NOT NULL DEFAULT 1');
  }

  const cardCols = db.prepare('PRAGMA table_info(flashcards)').all() as Array<{ name: string }>;
  if (!cardCols.some((c) => c.name === 'exam_period')) {
    db.exec("ALTER TABLE flashcards ADD COLUMN exam_period TEXT NOT NULL DEFAULT ''");
  }
  if (!cardCols.some((c) => c.name === 'similar_to_period')) {
    db.exec("ALTER TABLE flashcards ADD COLUMN similar_to_period TEXT NOT NULL DEFAULT ''");
  }

  const oralCols = db.prepare('PRAGMA table_info(oral_questions)').all() as Array<{ name: string }>;
  if (!oralCols.some((c) => c.name === 'examiner_surname')) {
    db.exec("ALTER TABLE oral_questions ADD COLUMN examiner_surname TEXT NOT NULL DEFAULT ''");
  }

  const personalNoteCols = db.prepare('PRAGMA table_info(user_topic_notes)').all() as Array<{ name: string }>;
  if (!personalNoteCols.some((c) => c.name === 'is_shared')) {
    db.exec('ALTER TABLE user_topic_notes ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0');
  }
  if (!personalNoteCols.some((c) => c.name === 'share_title')) {
    db.exec("ALTER TABLE user_topic_notes ADD COLUMN share_title TEXT NOT NULL DEFAULT ''");
  }
  if (!personalNoteCols.some((c) => c.name === 'shared_at')) {
    db.exec("ALTER TABLE user_topic_notes ADD COLUMN shared_at TEXT NOT NULL DEFAULT ''");
  }

  return db;
}
