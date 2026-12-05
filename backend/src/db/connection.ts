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
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'selected_term_id')) {
    db.exec('ALTER TABLE users ADD COLUMN selected_term_id INTEGER REFERENCES terms(id) ON DELETE SET NULL');
  }
  if (!userCols.some((c) => c.name === 'is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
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

  return db;
}
