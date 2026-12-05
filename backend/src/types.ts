import type Database from 'better-sqlite3';
import type { AppConfig } from './config.js';

export type RoleName = 'admin' | 'moderator' | 'qa_checker';

export interface UserRoleRow {
  id: number;
  user_id: number;
  term_id: number | null;
  role: RoleName;
}

export interface TermSummary {
  id: number;
  code: string;
  name: string;
  kind: 'donem' | 'staj';
}

export interface AuthUser {
  id: number;
  username: string;
  selected_term_id: number | null;
  selected_term: TermSummary | null;
  roles: UserRoleRow[];
  isAdmin: boolean;
}

export interface ModuleContext {
  db: Database.Database;
  config: AppConfig;
}
