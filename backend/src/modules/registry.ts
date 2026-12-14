import type { Express, Router } from 'express';
import type { ModuleContext } from '../types.js';
import { createAuthRouter } from './auth/index.js';
import { createCurriculumRouter } from './curriculum/index.js';
import { createNotesRouter } from './notes/index.js';
import { createAudioRouter } from './audio/index.js';
import { createProposalsRouter } from './proposals/index.js';
import { createFlashcardsRouter } from './flashcards/index.js';
import { createOralRouter } from './oral/index.js';
import { createHighYieldRouter } from './highyield/index.js';
import { createHarvestRouter } from './harvest/index.js';
import { createFeaturesRouter } from './features/index.js';
import { createModerationRouter } from './moderation/index.js';
import { createAuditRouter } from './audit/index.js';
import { createAdminRouter } from './admin/index.js';
import { createTtsRouter } from './tts/index.js';

export interface AppModule {
  name: string;
  mountPath: string;
  createRouter: (ctx: ModuleContext) => Router;
}

export const MODULE_REGISTRY: AppModule[] = [
  { name: 'auth', mountPath: '/api/auth', createRouter: createAuthRouter },
  { name: 'curriculum', mountPath: '/api/curriculum', createRouter: createCurriculumRouter },
  { name: 'notes', mountPath: '/api/notes', createRouter: createNotesRouter },
  { name: 'audio', mountPath: '/api/audio', createRouter: createAudioRouter },
  { name: 'tts', mountPath: '/api/tts', createRouter: createTtsRouter },
  { name: 'proposals', mountPath: '/api/proposals', createRouter: createProposalsRouter },
  { name: 'flashcards', mountPath: '/api/flashcards', createRouter: createFlashcardsRouter },
  { name: 'oral', mountPath: '/api/oral', createRouter: createOralRouter },
  { name: 'highyield', mountPath: '/api/highyield', createRouter: createHighYieldRouter },
  { name: 'harvest', mountPath: '/api/harvest', createRouter: createHarvestRouter },
  { name: 'features', mountPath: '/api/features', createRouter: createFeaturesRouter },
  { name: 'moderation', mountPath: '/api/moderation', createRouter: createModerationRouter },
  { name: 'audit', mountPath: '/api/audit', createRouter: createAuditRouter },
  { name: 'admin', mountPath: '/api/admin', createRouter: createAdminRouter },
];

export function mountModules(app: Express, ctx: ModuleContext): void {
  for (const mod of MODULE_REGISTRY) {
    app.use(mod.mountPath, mod.createRouter(ctx));
  }
}
