import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AppConfig } from './config.js';
import { parseExamPeriod } from './utils/examPeriod.js';
import { signToken } from './utils/crypto.js';
import { TtsService } from './modules/tts/service.js';
import { splitMarkdownIntoBlocks } from './modules/tts/textNormalizer.js';
import {
  clearCourseAbbreviationsCache,
  extractAbbreviationsFromMarkdown,
} from './utils/abbreviations.js';

let tmpDir: string;
let app: ReturnType<typeof createApp>['app'];
let db: ReturnType<typeof createApp>['db'];

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gelengi-test-'));
  const config: AppConfig = {
    port: 0,
    dataDir: tmpDir,
    dbPath: path.join(tmpDir, 'test.sqlite'),
    audioDir: path.join(tmpDir, 'uploads', 'audio'),
    sessionSecret: 'test-session-secret-only',
    logRetentionDays: 90,
    seedDemoData: true,
    transcriptionProvider: 'mock',
    openAiApiKey: '',
    localWhisperUrl: '',
    corsOrigin: '*',
    nodeEnv: 'test',
    ttsCacheDir: path.join(tmpDir, 'tts-cache'),
    ttsModelDir: path.join(tmpDir, 'tts-models'),
    ttsEngine: 'mock',
    ttsAudioFormat: 'wav',
    ttsNumThreads: 1,
    ttsSpeakerId: 0,
    ttsWorkerIdleMs: 60_000,
    ttsBgEnabled: false,
    ttsBgCpuThreshold: 50,
    ttsBgIntervalMs: 15_000,
  };
  const instance = createApp(config);
  app = instance.app;
  db = instance.db;
});

afterAll(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function loginAs(username: string, password = 'gelengi-demo-123'): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('Gelengi API entegrasyon testleri', () => {
  it('yalnızca kullanıcı adı, şifre ve KVKK onayı ile kayıt ve giriş yapar, scrypt hash saklar ve /me oturumu yeniler', async () => {
    const noKvkk = await request(app)
      .post('/api/auth/register')
      .send({ username: 'kvkk_yok', password: 'guvenli-sifre-99' });
    expect(noKvkk.status).toBe(400);

    const reg = await request(app)
      .post('/api/auth/register')
      .send({ username: 'yeni_hekim', password: 'guvenli-sifre-99', kvkk_accepted: true });

    expect(reg.status).toBe(201);
    expect(reg.body.user.username).toBe('yeni_hekim');
    expect(reg.body.token).toBeTruthy();

    const row = db
      .prepare('SELECT password_hash, kvkk_accepted_at FROM users WHERE username = ?')
      .get('yeni_hekim') as { password_hash: string; kvkk_accepted_at: string };
    expect(row.password_hash.startsWith('scrypt:')).toBe(true);
    expect(row.password_hash).not.toContain('guvenli-sifre-99');
    expect(row.kvkk_accepted_at).toBeTruthy();

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('yeni_hekim');
    expect(me.body.token).toBeTruthy();
  });

  it('her dönem için en fazla 1 moderatör ve farklı en fazla 3 çıkmış kontrol ekibi kuralını uygular', async () => {
    const adminToken = await loginAs('demo_admin');

    // Term 1 (Dönem 1 — Komite 1): demo_mod zaten moderatör -> ikinci moderatör atanamaz
    const dupMod = await request(app)
      .post('/api/moderation/terms/1/team')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: 'demo_qa1', role: 'moderator' });
    expect(dupMod.status).toBe(409);

    // demo_mod aynı dönem 1'de qa_checker olamaz
    const samePerson = await request(app)
      .post('/api/moderation/terms/1/team')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: 'demo_mod', role: 'qa_checker' });
    expect(samePerson.status).toBe(409);

    // Dönem 1'e 3 adet QA eklenebilir, 4. reddedilir
    const u1 = await request(app).post('/api/auth/register').send({ username: 'qa_test_a', password: 'password123', kvkk_accepted: true });
    const u2 = await request(app).post('/api/auth/register').send({ username: 'qa_test_b', password: 'password123', kvkk_accepted: true });
    const u3 = await request(app).post('/api/auth/register').send({ username: 'qa_test_c', password: 'password123', kvkk_accepted: true });
    const u4 = await request(app).post('/api/auth/register').send({ username: 'qa_test_d', password: 'password123', kvkk_accepted: true });

    for (const uname of [u1.body.user.username, u2.body.user.username, u3.body.user.username]) {
      const r = await request(app)
        .post('/api/moderation/terms/1/team')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ username: uname, role: 'qa_checker' });
      expect(r.status).toBe(201);
    }

    const fourthQa = await request(app)
      .post('/api/moderation/terms/1/team')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: u4.body.user.username, role: 'qa_checker' });
    expect(fourthQa.status).toBe(409);
  });

  it('anonim kullanıcı not ekleme talebi gönderir, moderatör onaylayınca konu güncellenir', async () => {
    const newSummary = 'Güncel apendektomi ve plastron izlem kriterleri eklendi.';
    const propRes = await request(app)
      .post('/api/proposals')
      .send({
        target_type: 'topic_super_summary',
        target_id: 1,
        term_id: 4, // Dönem 4 — Genel Cerrahi Stajı
        payload: { content: newSummary },
        reason: 'Süre bilgisi netleştirildi',
      });
    expect(propRes.status).toBe(201);
    const propId = propRes.body.proposal.id;

    // Öğrenci onaylayamaz
    const studentToken = await loginAs('demo_ogrenci');
    const forbidden = await request(app)
      .post(`/api/proposals/${propId}/review`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ decision: 'approved' });
    expect(forbidden.status).toBe(403);

    // Moderatör onaylar
    const modToken = await loginAs('demo_mod');
    const approve = await request(app)
      .post(`/api/proposals/${propId}/review`)
      .set('Authorization', `Bearer ${modToken}`)
      .send({ decision: 'approved', review_note: 'Uygun' });
    expect(approve.status).toBe(200);
    expect(approve.body.proposal.status).toBe('approved');

    const topicRes = await request(app).get('/api/curriculum/topics/1');
    expect(topicRes.body.topic.super_summary).toBe(newSummary);
  });

  it('çıkmış flashcard cevap kontrolü, deste değiştirme, SM-2 tekrar ve dışa aktarma çalışır', async () => {
    const qaToken = await loginAs('demo_qa1');
    const modToken = await loginAs('demo_mod');
    const adminToken = await loginAs('demo_admin');

    // İkinci bir deste oluştur ki deste değiştirme test edilsin
    const newDeck = await request(app)
      .post('/api/admin/decks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term_id: 4, name: 'Yedek Deste', description: 'Test taşıma destesi' });
    expect(newDeck.status).toBe(201);
    const targetDeckId = newDeck.body.deck.id;

    // Genel Cerrahi (term_id=4, deck_id=1) içindeki 1 numaralı kartı qa1 kontrol eder
    const verifyRes = await request(app)
      .patch('/api/flashcards/cards/1/verify')
      .set('Authorization', `Bearer ${qaToken}`)
      .send({ answer_status: 'verified', verification_note: 'Ders notu ile teyit edildi' });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.card.answer_status).toBe('verified');

    // Moderatör kartın destesini değiştirebilir
    const moveRes = await request(app)
      .patch('/api/flashcards/cards/1/move')
      .set('Authorization', `Bearer ${modToken}`)
      .send({ target_deck_id: targetDeckId });
    expect(moveRes.status).toBe(200);
    expect(moveRes.body.card.deck_id).toBe(targetDeckId);

    // Geri al (deste 1)
    await request(app)
      .patch('/api/flashcards/cards/1/move')
      .set('Authorization', `Bearer ${modToken}`)
      .send({ target_deck_id: 1 });

    // SM-2 tekrar kaydı
    const studentToken = await loginAs('demo_ogrenci');
    const revRes = await request(app)
      .post('/api/flashcards/cards/1/review')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ quality: 3 });
    expect(revRes.status).toBe(200);
    expect(revRes.body.review.repetitions).toBe(1);
    expect(revRes.body.review.interval_days).toBe(1);

    // Dışa aktarma (Anki TSV, JSON, CSV, MD)
    const tsvRes = await request(app)
      .get('/api/flashcards/export?format=anki_tsv')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(tsvRes.status).toBe(200);
    expect(tsvRes.text).toContain('#separator:tab');
    expect(tsvRes.text).toContain('Gelengi SM-2:');

    const jsonRes = await request(app)
      .get('/api/flashcards/export?format=json')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.count).toBeGreaterThan(0);

    const csvRes = await request(app).get('/api/flashcards/export?format=csv');
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('ease_factor');

    const mdRes = await request(app).get('/api/flashcards/export?format=md');
    expect(mdRes.status).toBe(200);
    expect(mdRes.text).toContain('# Gelengi Flashcard');
  });

  it('sınav sonrası soru toplama benzerlik gruplarını oluşturur ve flashcarda dönüştürür', async () => {
    const addRes = await request(app)
      .post('/api/harvest/sessions/1/questions')
      .send({
        stem: 'Akut apandisit şüphesi olan 24 haftalık gebede ilk tercih görüntüleme hangisidir?',
        options: ['Ultrasonografi', 'BT'],
        answer_hint: 'Ultrasonografi (USG)',
      });
    expect(addRes.status).toBe(201);
    const qId = addRes.body.question.id;

    const listRes = await request(app).get('/api/harvest/sessions/1/questions');
    expect(listRes.status).toBe(200);
    expect(listRes.body.clusters.length).toBeGreaterThan(0);

    const qaToken = await loginAs('demo_qa1');
    const promoteRes = await request(app)
      .post(`/api/harvest/questions/${qId}/promote`)
      .set('Authorization', `Bearer ${qaToken}`)
      .send({ is_high_yield: true });
    expect(promoteRes.status).toBe(201);
    expect(promoteRes.body.flashcard.source_type).toBe('cikmis');
    expect(promoteRes.body.flashcard.answer_status).toBe('unverified');
  });

  it('denetim kayıtları (audit log) kişisel veri olmadan kaydedilir', async () => {
    const modToken = await loginAs('demo_mod');
    const auditRes = await request(app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${modToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.logs.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(auditRes.body.logs);
    expect(serialized).not.toContain('ip');
    expect(serialized).not.toContain('email');
  });

  it('kayıt sırasında dönem/staj seçilir ve profil üzerinden değiştirilebilir', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      username: 'stajyer_hekim',
      password: 'guvenli-sifre-88',
      selected_term_id: 4,
      kvkk_accepted: true,
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.selected_term_id).toBe(4);
    expect(reg.body.user.selected_term.kind).toBe('staj');

    const patch = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({ selected_term_id: 1 });
    expect(patch.status).toBe(200);
    expect(patch.body.user.selected_term_id).toBe(1);
    expect(patch.body.user.selected_term.kind).toBe('donem');
  });

  it('sözlü simülatörü ve SM-2 aralıklı tekrarı yalnızca Dönem 4-5 stajları için aktiftir', async () => {
    // term_id=1..3 (Dönem 1-2-3 komiteler) -> boş liste ve staj_only döner
    for (const donemId of [1, 2, 3]) {
      const donemOral = await request(app).get(`/api/oral/questions?term_id=${donemId}`);
      expect(donemOral.status).toBe(200);
      expect(donemOral.body.questions).toEqual([]);
      expect(donemOral.body.staj_only).toBe(true);
    }

    // term_id=4 (Genel Cerrahi Stajı) -> sözlü soruları döner
    const stajOral = await request(app).get('/api/oral/questions?term_id=4');
    expect(stajOral.status).toBe(200);
    expect(stajOral.body.questions.length).toBeGreaterThan(0);

    // Sözlü SM-2 çalışma ve puanlama
    const studentToken = await loginAs('demo_ogrenci');
    const studyRes = await request(app)
      .get('/api/oral/study?term_id=4')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studyRes.status).toBe(200);
    expect(studyRes.body.questions.length).toBeGreaterThan(0);

    const qId = studyRes.body.questions[0].id;
    const revRes = await request(app)
      .post(`/api/oral/questions/${qId}/review`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ quality: 3 });
    expect(revRes.status).toBe(200);
    expect(revRes.body.review.repetitions).toBe(1);
    expect(revRes.body.review.interval_days).toBe(1);

    // dönem için sözlü önerisi 400 ile reddedilir
    const badProposal = await request(app)
      .post('/api/proposals')
      .send({
        target_type: 'oral_question_add',
        term_id: 2,
        payload: { prompt: 'Dönem sorusu denemesi', model_answer: 'Yanıt' },
      });
    expect(badProposal.status).toBe(400);
  });

  it('bütün stajı karışık çalışma ve notunu okudum işaretli dersleri karışık çözme çalışır', async () => {
    const studentToken = await loginAs('demo_ogrenci');

    // Tüm staj (term_id=4 -> Genel Cerrahi Stajı) karışık Anki modu
    const allTermRes = await request(app)
      .get('/api/flashcards/study?termId=4&shuffle=true&includeAll=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(allTermRes.status).toBe(200);
    expect(allTermRes.body.cards.length).toBeGreaterThan(0);
    expect(allTermRes.body.cards.every((c: { term_id: number }) => c.term_id === 4)).toBe(true);

    // demo_ogrenci Akut Apandisit (topic_id=1) için 'completed' (Notunu Okudum) işaretli
    const studiedRes = await request(app)
      .get('/api/flashcards/study?termId=4&studiedOnly=true&shuffle=true&includeAll=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studiedRes.status).toBe(200);
    expect(studiedRes.body.cards.length).toBeGreaterThan(0);
    expect(studiedRes.body.cards.every((c: { topic_id: number }) => c.topic_id === 1)).toBe(true);
  });

  it('admin paneli uçları yalnız admin yetkisine açıktır ve dönem/kullanıcı yönetir', async () => {
    const studentToken = await loginAs('demo_ogrenci');
    const denied = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(denied.status).toBe(403);

    const adminToken = await loginAs('demo_admin');
    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);
    expect(overview.body.counts.terms).toBeGreaterThanOrEqual(9);

    const createdTerm = await request(app)
      .post('/api/admin/terms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'D5-ORT', name: 'Dönem 5 — Ortopedi Stajı', kind: 'staj', sort_order: 20 });
    expect(createdTerm.status).toBe(201);
    const newTermId = createdTerm.body.term.id;

    const usersRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(usersRes.status).toBe(200);
    const target = usersRes.body.users.find((u: { username: string }) => u.username === 'yeni_hekim');
    expect(target).toBeTruthy();

    const grant = await request(app)
      .patch(`/api/admin/users/${target.id}/admin`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_admin: true });
    expect(grant.status).toBe(200);

    const delTerm = await request(app)
      .delete(`/api/admin/terms/${newTermId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delTerm.status).toBe(200);
  });

  it('CSV şablonu döner ve yetkili moderatör/admin CSV ders programı içe aktarabilir', async () => {
    const tpl = await request(app).get('/api/curriculum/csv-template');
    expect(tpl.status).toBe(200);
    expect(tpl.text).toContain('week_number,day_of_week,lesson_date,start_time');

    const studentToken = await loginAs('demo_ogrenci');
    const csvPayload = [
      'week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield',
      '2,Pazartesi,2026-03-09,09:00,10:50,Genel Cerrahi,"Üst GİS Kanama, Varis Yönetimi",2,1,1',
      '2,Salı,2026-03-10,11:00,11:50,Genel Cerrahi,Meme Hastalıkları,1,0,1',
    ].join('\n');

    const forbidden = await request(app)
      .post('/api/curriculum/terms/4/import-csv')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ csv: csvPayload });
    expect(forbidden.status).toBe(403);

    const modToken = await loginAs('demo_mod');
    const imported = await request(app)
      .post('/api/curriculum/terms/4/import-csv')
      .set('Authorization', `Bearer ${modToken}`)
      .send({ csv: csvPayload });
    expect(imported.status).toBe(201);
    expect(imported.body.imported_topics).toBe(2);

    // Noktalı virgül (;) ayırıcılı CSV de desteklenir
    const semiCsv = [
      'week_number;day_of_week;lesson_date;start_time;end_time;course_name;title;lecture_hours;requires_qr;is_high_yield',
      '3;Çarşamba;2026-03-18;13:30;14:20;Çocuk Cerrahisi;Piloroplasti;1;1;1',
    ].join('\n');
    const semiImported = await request(app)
      .post('/api/curriculum/terms/4/import-csv')
      .set('Authorization', `Bearer ${modToken}`)
      .send({ csv: semiCsv });
    expect(semiImported.status).toBe(201);
    expect(semiImported.body.imported_topics).toBe(1);

    const syllabus = await request(app).get('/api/curriculum/terms/4/syllabus');
    expect(syllabus.status).toBe(200);
    const gisTopic = syllabus.body.topics.find((t: { title: string }) => t.title.includes('Varis'));
    expect(gisTopic).toBeTruthy();
    expect(gisTopic.start_time).toBe('09:00');
    expect(gisTopic.end_time).toBe('10:50');
    expect(gisTopic.requires_qr).toBe(1);
    expect(gisTopic.lesson_date).toBe('2026-03-09');
  });

  it('deste adından 25-26A / 25-26Aai yıl ve benzerlik bilgisini ayırır ve .apkg içe aktarır', async () => {
    expect(parseExamPeriod('25-26A')).toEqual({ exam_period: '25-26A', similar_to_period: '' });
    expect(parseExamPeriod('25-26Aai')).toEqual({ exam_period: '', similar_to_period: '25-26A' });
    expect(parseExamPeriod('Donem4::GenelCerrahi::25-26Dai')).toEqual({
      exam_period: '',
      similar_to_period: '25-26D',
    });
    expect(parseExamPeriod('23-24Ai')).toEqual({ exam_period: '', similar_to_period: '23-24' });
    expect(parseExamPeriod('2024-2025 Benzeri')).toEqual({ exam_period: '', similar_to_period: '24-25' });

    // Seçili destede (deckId=1 -> Genel Cerrahi Yazılı Çıkmışları) yalnız okunmuş konular
    const studentToken = await loginAs('demo_ogrenci');
    const deckStudied = await request(app)
      .get('/api/flashcards/study?deckId=1&studiedOnly=true&shuffle=true&includeAll=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(deckStudied.status).toBe(200);
    expect(deckStudied.body.cards.length).toBeGreaterThan(0);
    expect(deckStudied.body.cards.every((c: { deck_id: number; topic_id: number }) => c.deck_id === 1 && c.topic_id === 1)).toBe(true);

    // Filtered Deck (odid + did) içeren sentetik .apkg oluştur ve /api/flashcards/import-apkg ile aktar
    const apkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gelengi-apkg-src-'));
    const ankiDbPath = path.join(apkgDir, 'collection.anki2');
    const ankiDb = new Database(ankiDbPath);
    ankiDb.exec(`
      CREATE TABLE col (decks TEXT NOT NULL);
      CREATE TABLE notes (id INTEGER PRIMARY KEY, flds TEXT NOT NULL, tags TEXT NOT NULL);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER NOT NULL, did INTEGER NOT NULL, odid INTEGER NOT NULL DEFAULT 0);
    `);
    const decksJson = JSON.stringify({
      10: { name: 'Donem4::GenelCerrahi::25-26A' },
      20: { name: 'Donem4::GenelCerrahi::25-26Aai' },
      30: { name: 'Donem4::GenelCerrahi::Genel_Cerrahi::Akut_Apandisit Filtered Deck' },
    });
    ankiDb.prepare('INSERT INTO col (decks) VALUES (?)').run(decksJson);
    ankiDb
      .prepare('INSERT INTO notes (id, flds, tags) VALUES (?, ?, ?)')
      .run(101, 'Soru 25-26A ön yüz\x1fCevap 25-26A arka yüz', 'Akut_Apandisit');
    ankiDb
      .prepare('INSERT INTO notes (id, flds, tags) VALUES (?, ?, ?)')
      .run(102, 'Soru 25-26Aai ön yüz<br>detay\x1fCevap 25-26Aai', '');
    // Filtered deck did=30, original deck odid=10 / 20
    ankiDb.prepare('INSERT INTO cards (id, nid, did, odid) VALUES (?, ?, ?, ?)').run(1001, 101, 30, 10);
    ankiDb.prepare('INSERT INTO cards (id, nid, did, odid) VALUES (?, ?, ?, ?)').run(1002, 102, 30, 20);
    ankiDb.close();

    const apkgZip = path.join(apkgDir, 'gc.apkg');
    execFileSync('python3', ['-m', 'zipfile', '-c', apkgZip, ankiDbPath]);

    const modToken = await loginAs('demo_mod');
    const upRes = await request(app)
      .post('/api/flashcards/import-apkg')
      .set('Authorization', `Bearer ${modToken}`)
      .field('deck_id', '1')
      .attach('file', apkgZip);
    expect(upRes.status).toBe(201);
    expect(upRes.body.imported_cards).toBe(2);
    expect(upRes.body.detected_periods).toContain('25-26A Çıkmış');
    expect(upRes.body.detected_periods).toContain('25-26A Benzeri');

    const cardsRes = await request(app).get('/api/flashcards/decks/1/cards');
    const c2526 = cardsRes.body.cards.find((c: { front: string }) => c.front.includes('25-26A ön yüz'));
    const c2526Ai = cardsRes.body.cards.find((c: { front: string }) => c.front.includes('25-26Aai ön yüz'));
    expect(c2526.exam_period).toBe('25-26A');
    expect(c2526.similar_to_period).toBe('');
    expect(c2526Ai.exam_period).toBe('');
    expect(c2526Ai.similar_to_period).toBe('25-26A');

    fs.rmSync(apkgDir, { recursive: true, force: true });
  });

  it('deste kart listesi sayfalama ve çalışma kuyruğu küçük paketlerle (limit + excludeIds) çalışır', async () => {
    const page1 = await request(app).get('/api/flashcards/decks/1/cards?limit=1&offset=0');
    expect(page1.status).toBe(200);
    expect(page1.body.cards.length).toBe(1);
    expect(page1.body.total).toBeGreaterThan(1);
    expect(page1.body.has_more).toBe(true);

    const study1 = await request(app).get('/api/flashcards/study?deckId=1&limit=1&includeAll=true');
    expect(study1.status).toBe(200);
    expect(study1.body.cards.length).toBe(1);
    expect(study1.body.total_matching).toBeGreaterThan(1);
    expect(study1.body.has_more).toBe(true);

    const firstId = study1.body.cards[0].id;
    const study2 = await request(app).get(
      `/api/flashcards/study?deckId=1&limit=1&includeAll=true&excludeIds=${firstId}`
    );
    expect(study2.status).toBe(200);
    expect(study2.body.cards.length).toBe(1);
    expect(study2.body.cards[0].id).not.toBe(firstId);
  });

  it('kardeş konularda (-1/-2) okunan konu filtresi eşleşir ve kartta topic_title döner', async () => {
    const t1 = db
      .prepare("INSERT INTO topics (course_id, week_number, day_of_week, schedule_order, title) VALUES (1, 1, 1, 9, 'Meme Kardeş Testi-1')")
      .run();
    const t2 = db
      .prepare("INSERT INTO topics (course_id, week_number, day_of_week, schedule_order, title) VALUES (1, 2, 1, 9, 'Meme Kardeş Testi-2')")
      .run();
    const tp1 = Number(t1.lastInsertRowid);
    const tp2 = Number(t2.lastInsertRowid);

    db.prepare(
      "INSERT INTO flashcards (deck_id, topic_id, front, back, source_type) VALUES (1, ?, 'Kardeş test sorusu', 'Cevap', 'cikmis')"
    ).run(tp1);

    const res = await request(app).get(
      `/api/flashcards/study?deckId=1&topicIds=${tp2}&includeAll=true`
    );
    expect(res.status).toBe(200);
    const hit = res.body.cards.find((c: { front: string }) => c.front === 'Kardeş test sorusu');
    expect(hit).toBeDefined();
    expect(hit.topic_id).toBe(tp1);
    expect(hit.topic_title).toBe('Meme Kardeş Testi-1');
  });

  it('GET /api/health sürüm ve commit bilgisi döndürür', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.version).toBe('string');
    expect(typeof res.body.commit).toBe('string');
  });

  it('admin yeni yönetici/kullanıcı oluşturabilir, devre dışı bırakabilir, silebilir ve Test Modu kaydı kapatır', async () => {
    const adminToken = await loginAs('demo_admin');

    // Yeni bir yönetici hesabı oluştur
    const createRes = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: 'yeni_yonetici', password: 'guclu-parola-123', is_admin: true });
    expect(createRes.status).toBe(201);
    const yeniAdminId = createRes.body.id as number;

    // İkinci bir test kullanıcısı oluştur (devre dışı bırakma testi için)
    const createStudent = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: 'kilitleme_testi', password: 'guclu-parola-123', is_admin: false });
    expect(createStudent.status).toBe(201);
    const studentId = createStudent.body.id as number;

    // Yeni yöneticiyle giriş yapıp kendi hesabını silmeye çalışınca 400 alınır, başkasını silebilir
    const yeniAdminToken = await loginAs('yeni_yonetici', 'guclu-parola-123');
    const selfDel = await request(app)
      .delete(`/api/admin/users/${yeniAdminId}`)
      .set('Authorization', `Bearer ${yeniAdminToken}`);
    expect(selfDel.status).toBe(400);

    // Devre dışı bırakılan kullanıcı giriş yapamaz ve /me oturumu düşer
    const disableRes = await request(app)
      .patch(`/api/admin/users/${studentId}/active`)
      .set('Authorization', `Bearer ${yeniAdminToken}`)
      .send({ is_active: false });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.is_active).toBe(0);

    const lockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kilitleme_testi', password: 'guclu-parola-123' });
    expect(lockedLogin.status).toBe(403);

    // Kullanıcıyı tekrar aktif et
    const enableRes = await request(app)
      .patch(`/api/admin/users/${studentId}/active`)
      .set('Authorization', `Bearer ${yeniAdminToken}`)
      .send({ is_active: true });
    expect(enableRes.status).toBe(200);
    const unlockedToken = await loginAs('kilitleme_testi', 'guclu-parola-123');
    expect(unlockedToken).toBeTruthy();

    // Test modu (yalnızca admin hesap açabilir)
    const testModeOn = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${yeniAdminToken}`)
      .send({ test_mode_invite_only: true });
    expect(testModeOn.status).toBe(200);
    expect(testModeOn.body.test_mode_invite_only).toBe(true);

    const regStatus = await request(app).get('/api/auth/registration-status');
    expect(regStatus.status).toBe(200);
    expect(regStatus.body.invite_only).toBe(true);

    const blockedReg = await request(app)
      .post('/api/auth/register')
      .send({ username: 'disardan_kayit', password: 'guclu-parola-123', kvkk_accepted: true });
    expect(blockedReg.status).toBe(403);

    // Test modunda anonim kullanıcı içeriklere erişemez, giriş yapmış kullanıcı erişir
    const anonTerms = await request(app).get('/api/curriculum/terms');
    expect(anonTerms.status).toBe(401);
    const anonDecks = await request(app).get('/api/flashcards/decks?term_id=4');
    expect(anonDecks.status).toBe(401);

    const authTerms = await request(app)
      .get('/api/curriculum/terms')
      .set('Authorization', `Bearer ${yeniAdminToken}`);
    expect(authTerms.status).toBe(200);

    // Test modunu kapat ve oluşturulan test hesaplarını temizle
    await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ test_mode_invite_only: false });

    // Güvenlik başlıkları ve gizlenen ses kaydı API koruması
    const healthSecRes = await request(app).get('/api/health');
    expect(healthSecRes.status).toBe(200);
    expect(healthSecRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthSecRes.headers['x-frame-options']).toBe('DENY');
    expect(healthSecRes.headers['x-powered-by']).toBeUndefined();

    // Admin ses kaydı yükleme gizleme ayarını açıp kapatabilmeli; kapalıyken API reddetmeli
    const audioHideOn = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ audio_upload_hidden: true });
    expect(audioHideOn.status).toBe(200);
    expect(audioHideOn.body.audio_upload_hidden).toBe(true);

    const statusHidden = await request(app).get('/api/auth/registration-status');
    expect(statusHidden.status).toBe(200);
    expect(statusHidden.body.audio_upload_hidden).toBe(true);

    const hiddenAudioList = await request(app).get('/api/audio/topics/1/audio');
    expect(hiddenAudioList.status).toBe(200);
    expect(hiddenAudioList.body.recordings).toEqual([]);

    const hiddenAudioUpload = await request(app)
      .post('/api/audio/topics/1/audio')
      .attach('file', Buffer.from('fake'), { filename: 'ders.mp3', contentType: 'audio/mpeg' });
    expect(hiddenAudioUpload.status).toBe(403);

    const audioHideOff = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ audio_upload_hidden: false });
    expect(audioHideOff.status).toBe(200);
    expect(audioHideOff.body.audio_upload_hidden).toBe(false);

    // Sınıf / kayıt davet kodu ayarlandığında doğru kodu girmeyen kayıt olamaz
    const setCodeRes = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ registration_passcode: 'sinif-2026' });
    expect(setCodeRes.status).toBe(200);
    expect(setCodeRes.body.registration_passcode).toBe('sinif-2026');

    const codeStatusRes = await request(app).get('/api/auth/registration-status');
    expect(codeStatusRes.status).toBe(200);
    expect(codeStatusRes.body.registration_passcode_required).toBe(true);
    expect(codeStatusRes.body.registration_passcode).toBeUndefined();

    const wrongCodeReg = await request(app).post('/api/auth/register').send({
      username: 'davetsiz_kullanici',
      password: 'guclu-parola-123',
      registration_passcode: 'yanlis-kod',
      kvkk_accepted: true,
    });
    expect(wrongCodeReg.status).toBe(403);

    const rightCodeReg = await request(app).post('/api/auth/register').send({
      username: 'davetli_kullanici',
      password: 'guclu-parola-123',
      registration_passcode: 'sinif-2026',
      kvkk_accepted: true,
    });
    expect(rightCodeReg.status).toBe(201);

    await request(app)
      .delete(`/api/admin/users/${rightCodeReg.body.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const clearCodeRes = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ registration_passcode: '' });
    expect(clearCodeRes.status).toBe(200);
    expect(clearCodeRes.body.registration_passcode).toBe('');

    const clearedStatusRes = await request(app).get('/api/auth/registration-status');
    expect(clearedStatusRes.status).toBe(200);
    expect(clearedStatusRes.body.registration_passcode_required).toBe(false);

    // Siteyi admin dışında herkese kapatma kilidi
    const studentToken = await loginAs('demo_ogrenci');
    const maintOn = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maintenance_admin_only: true });
    expect(maintOn.status).toBe(200);
    expect(maintOn.body.maintenance_admin_only).toBe(true);

    const anonBlocked = await request(app).get('/api/curriculum/terms');
    expect(anonBlocked.status).toBe(503);

    const studentBlocked = await request(app)
      .get('/api/curriculum/terms')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentBlocked.status).toBe(503);

    const adminAllowed = await request(app)
      .get('/api/curriculum/terms')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminAllowed.status).toBe(200);

    const maintOff = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maintenance_admin_only: false });
    expect(maintOff.status).toBe(200);
    expect(maintOff.body.maintenance_admin_only).toBe(false);

    const studentRestored = await request(app)
      .get('/api/curriculum/terms')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentRestored.status).toBe(200);

    // Anonim modu kapatma (giriş zorunlu ama kayıt hâlâ açık)
    const anonOff = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ anon_access_disabled: true });
    expect(anonOff.status).toBe(200);
    expect(anonOff.body.anon_access_disabled).toBe(true);

    const anonStatus = await request(app).get('/api/auth/registration-status');
    expect(anonStatus.status).toBe(200);
    expect(anonStatus.body.anon_access_disabled).toBe(true);

    // Kayıt formu için dönem listesi 200 döner, müfredat ve kartlar anonime 401 döner
    const anonTermsAllowed = await request(app).get('/api/curriculum/terms');
    expect(anonTermsAllowed.status).toBe(200);

    const anonSylBlocked = await request(app).get('/api/curriculum/terms/4/syllabus');
    expect(anonSylBlocked.status).toBe(401);

    const anonDecksBlocked = await request(app).get('/api/flashcards/decks?term_id=4');
    expect(anonDecksBlocked.status).toBe(401);

    const studentSylOk = await request(app)
      .get('/api/curriculum/terms/4/syllabus')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentSylOk.status).toBe(200);

    const regWhileAnonOff = await request(app).post('/api/auth/register').send({
      username: 'anon_kapali_kayit',
      password: 'parola-1234',
      selected_term_id: 4,
      kvkk_accepted: true,
    });
    expect(regWhileAnonOff.status).toBe(201);
    await request(app)
      .delete(`/api/admin/users/${regWhileAnonOff.body.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const anonOn = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ anon_access_disabled: false });
    expect(anonOn.status).toBe(200);
    expect(anonOn.body.anon_access_disabled).toBe(false);

    const anonSylRestored = await request(app).get('/api/curriculum/terms/4/syllabus');
    expect(anonSylRestored.status).toBe(200);

    const delYeniAdmin = await request(app)
      .delete(`/api/admin/users/${yeniAdminId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delYeniAdmin.status).toBe(200);
  });

  it('moderasyon ekip listesinde kullanıcı adlarını yalnızca admin görür', async () => {
    const adminToken = await loginAs('demo_admin');
    const modToken = await loginAs('demo_mod');

    const adminTeam = await request(app)
      .get('/api/moderation/terms/4/team')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminTeam.status).toBe(200);
    expect(Array.isArray(adminTeam.body.users)).toBe(true);
    expect(adminTeam.body.users.length).toBeGreaterThan(0);

    const modTeam = await request(app)
      .get('/api/moderation/terms/4/team')
      .set('Authorization', `Bearer ${modToken}`);
    expect(modTeam.status).toBe(200);
    expect(modTeam.body.users).toEqual([]);
  });

  it('flashcard SM-2 istatistikleri, müfredat özet arama, sözlü okunan filtre ve kişisel karalama çalışır', async () => {
    const studentToken = await loginAs('demo_ogrenci');

    // Flashcard SM-2 stats
    const statsRes = await request(app)
      .get('/api/flashcards/stats?termId=4')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.total).toBeGreaterThan(0);
    expect(Array.isArray(statsRes.body.upcoming_7d)).toBe(true);
    expect(statsRes.body.upcoming_7d.length).toBe(7);

    // Müfredat ?search= özet içinde arama
    const searchRes = await request(app).get(
      '/api/curriculum/terms/4/syllabus?search=plastron'
    );
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.topics.some((t: { id: number }) => t.id === 1)).toBe(true);

    // Kişisel not + kalem çizimi kaydet ve oku
    const saveNote = await request(app)
      .put('/api/notes/topics/1/personal')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        text_note: 'Sözlü için kritik nokta',
        strokes_json: JSON.stringify([{ color: '#111827', width: 2.5, points: [[10, 10], [20, 25]] }]),
        canvas_height: 820,
      });
    expect(saveNote.status).toBe(200);
    expect(saveNote.body.note.canvas_height).toBe(820);

    const getNote = await request(app)
      .get('/api/notes/topics/1/personal')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(getNote.status).toBe(200);
    expect(getNote.body.note.text_note).toBe('Sözlü için kritik nokta');

    // Sözlü çalışmada studiedOnly=true yalnızca Notunu Okudum (completed) konuları getirir
    const oralEmpty = await request(app)
      .get('/api/oral/study?term_id=4&studiedOnly=true&includeAll=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(oralEmpty.status).toBe(200);
    const beforeCount = oralEmpty.body.questions.length;

    await request(app)
      .patch('/api/curriculum/topics/1/progress')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ status: 'completed' });

    const oralAfter = await request(app)
      .get('/api/oral/study?term_id=4&studiedOnly=true&includeAll=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(oralAfter.status).toBe(200);
    expect(oralAfter.body.questions.length).toBeGreaterThanOrEqual(beforeCount);

    // Sözlü SM-2 / Anki istatistikleri
    const oralStatsRes = await request(app)
      .get('/api/oral/stats?term_id=4')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(oralStatsRes.status).toBe(200);
    expect(oralStatsRes.body.total).toBeGreaterThan(0);
    expect(Array.isArray(oralStatsRes.body.upcoming_7d)).toBe(true);
    expect(oralStatsRes.body.upcoming_7d.length).toBe(7);

    // Sınav tarihi (GC varsayılan 30-31.12.2026 ve moderatör güncelleme yetkisi)
    const termsRes = await request(app).get('/api/curriculum/terms');
    expect(termsRes.status).toBe(200);
    const gcTerm = (termsRes.body.terms as Array<{ id: number; code: string; exam_start_date: string; exam_end_date: string }>).find(
      (t) => t.code === 'D4-GC'
    );
    expect(gcTerm).toBeDefined();
    expect(gcTerm!.exam_start_date).toBe('2026-12-30');
    expect(gcTerm!.exam_end_date).toBe('2026-12-31');

    const studentExamForbidden = await request(app)
      .patch(`/api/curriculum/terms/${gcTerm!.id}/exam-date`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ exam_start_date: '2026-12-25', exam_end_date: '2026-12-26' });
    expect(studentExamForbidden.status).toBe(403);

    const modToken = await loginAs('demo_mod');
    const modExamOk = await request(app)
      .patch(`/api/curriculum/terms/${gcTerm!.id}/exam-date`)
      .set('Authorization', `Bearer ${modToken}`)
      .send({ exam_start_date: '2026-12-28', exam_end_date: '2026-12-29' });
    expect(modExamOk.status).toBe(200);
    expect(modExamOk.body.term.exam_start_date).toBe('2026-12-28');

    const restoreExam = await request(app)
      .patch(`/api/curriculum/terms/${gcTerm!.id}/exam-date`)
      .set('Authorization', `Bearer ${modToken}`)
      .send({ exam_start_date: '2026-12-30', exam_end_date: '2026-12-31' });
    expect(restoreExam.status).toBe(200);
    expect(restoreExam.body.term.exam_end_date).toBe('2026-12-31');

    // Çizimli kişisel notu sınıfla paylaşma ve kaldırınca listeden düşme
    const shareRes = await request(app)
      .post('/api/notes/topics/1/personal/share')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ share_title: 'Apandisit Vurgulu Notlarım' });
    expect(shareRes.status).toBe(200);
    expect(shareRes.body.note.is_shared).toBe(1);

    const sharedList = await request(app).get('/api/notes/topics/1/shared-notes');
    expect(sharedList.status).toBe(200);
    expect(
      sharedList.body.notes.some(
        (n: { username: string; share_title: string }) =>
          n.username === 'demo_ogrenci' && n.share_title === 'Apandisit Vurgulu Notlarım'
      )
    ).toBe(true);

    const unshareRes = await request(app)
      .delete('/api/notes/topics/1/personal/share')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(unshareRes.status).toBe(200);

    const sharedAfter = await request(app).get('/api/notes/topics/1/shared-notes');
    expect(sharedAfter.status).toBe(200);
    expect(
      sharedAfter.body.notes.some((n: { username: string }) => n.username === 'demo_ogrenci')
    ).toBe(false);

    // Katkı liderlik tablosu
    const lbRes = await request(app).get('/api/notes/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(Array.isArray(lbRes.body.leaders)).toBe(true);
    expect(lbRes.body.leaders.length).toBeGreaterThan(0);
    expect(lbRes.body.leaders[0].username).toBeTruthy();
    expect(lbRes.body.leaders[0].total_score).toBeGreaterThan(0);

    // Global hızlı arama ve çevrimdışı paket
    const globalSearch = await request(app).get('/api/curriculum/search?q=apandisit&termId=4');
    expect(globalSearch.status).toBe(200);
    expect(globalSearch.body.topics.length).toBeGreaterThan(0);

    const offlinePack = await request(app).get('/api/curriculum/terms/4/offline-pack');
    expect(offlinePack.status).toBe(200);
    expect(offlinePack.body.topics.length).toBeGreaterThan(0);
    expect(
      offlinePack.body.topics.some((t: { id: number; summary: string }) => t.id === 1 && t.summary.length > 0)
    ).toBe(true);

    // Favoriler (bookmark) ekle / listele / çıkar
    const bmOn = await request(app)
      .post('/api/notes/bookmarks/toggle')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ item_type: 'topic', item_id: 1 });
    expect(bmOn.status).toBe(200);
    expect(bmOn.body.bookmarked).toBe(true);

    const bmList = await request(app)
      .get('/api/notes/bookmarks')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(bmList.status).toBe(200);
    expect(bmList.body.ids.topic).toContain(1);

    // Zorlandığım kartlar & sözlü soruları + 60 günlük aktivite / streak
    await request(app)
      .post('/api/flashcards/cards/1/review')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ quality: 1 });
    const diffCards = await request(app)
      .get('/api/flashcards/study?termId=4&difficultOnly=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(diffCards.status).toBe(200);
    expect(diffCards.body.cards.some((c: { id: number }) => c.id === 1)).toBe(true);

    const oralQ = db.prepare('SELECT id FROM oral_questions LIMIT 1').get() as { id: number } | undefined;
    if (oralQ) {
      await request(app)
        .post(`/api/oral/questions/${oralQ.id}/review`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ quality: 1 });
      const diffOral = await request(app)
        .get('/api/oral/study?term_id=4&difficultOnly=true')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(diffOral.status).toBe(200);
      expect(diffOral.body.questions.some((q: { id: number }) => q.id === oralQ.id)).toBe(true);
    }

    await request(app)
      .post('/api/notes/activity/minutes')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ minutes: 25 });

    const activityRes = await request(app)
      .get('/api/notes/activity')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(activityRes.status).toBe(200);
    expect(activityRes.body.days.length).toBe(60);
    expect(activityRes.body.streak_days).toBeGreaterThanOrEqual(1);
    expect(activityRes.body.today_minutes).toBeGreaterThanOrEqual(25);

    // Hata Defteri: quality=1 ile otomatik eklenmeli, ipucu ve çözüm güncellenmeli
    const mistakesRes = await request(app)
      .get('/api/notes/mistakes')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(mistakesRes.status).toBe(200);
    expect(mistakesRes.body.unresolved_count).toBeGreaterThanOrEqual(1);
    const flashMistake = mistakesRes.body.mistakes.find(
      (m: { item_type: string; item_id: number }) => m.item_type === 'flashcard' && m.item_id === 1
    );
    expect(flashMistake).toBeTruthy();

    const patchMistake = await request(app)
      .patch(`/api/notes/mistakes/${flashMistake.id}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ reason_note: 'McBurney vs Rovsing ayrımına dikkat et', resolved: true });
    expect(patchMistake.status).toBe(200);
    expect(patchMistake.body.mistake.reason_note).toBe('McBurney vs Rovsing ayrımına dikkat et');
    expect(patchMistake.body.mistake.resolved).toBe(1);

    // Çalışma Listeleri (Playlist) oluşturma, öğe ekleme, paylaşım kodu ve silme
    const plCreate = await request(app)
      .post('/api/notes/playlists')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ title: 'Cuma Sözlüsü Son Tekrar', description: 'Acil konular', is_shared: true });
    expect(plCreate.status).toBe(201);
    const playlistId = plCreate.body.playlist.id;
    const shareCode = plCreate.body.playlist.share_code;
    expect(shareCode).toBeTruthy();

    const plAddTopic = await request(app)
      .post(`/api/notes/playlists/${playlistId}/items`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ item_type: 'topic', item_id: 1 });
    expect(plAddTopic.status).toBe(201);

    const plAddCard = await request(app)
      .post(`/api/notes/playlists/${playlistId}/items`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ item_type: 'flashcard', item_id: 1 });
    expect(plAddCard.status).toBe(201);
    expect(plAddCard.body.items.length).toBe(2);

    const plShared = await request(app).get(`/api/notes/playlists/shared/${shareCode}`);
    expect(plShared.status).toBe(200);
    expect(plShared.body.playlist.title).toBe('Cuma Sözlüsü Son Tekrar');
    expect(plShared.body.items.length).toBe(2);

    const plDel = await request(app)
      .delete(`/api/notes/playlists/${playlistId}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(plDel.status).toBe(200);

    // Tam Kişisel Yedek Dışa/İçe Aktarma (Export & Import)
    const exportRes = await request(app)
      .get('/api/notes/export')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.version).toBe(1);
    expect(exportRes.body.personal_notes.length).toBeGreaterThanOrEqual(1);
    expect(exportRes.body.bookmarks.length).toBeGreaterThanOrEqual(1);

    const importRes = await request(app)
      .post('/api/notes/import')
      .set('Authorization', `Bearer ${studentToken}`)
      .send(exportRes.body);
    expect(importRes.status).toBe(200);
    expect(importRes.body.ok).toBe(true);
    expect(importRes.body.restored.personal_notes).toBeGreaterThanOrEqual(1);
  });

  it('moderatör ders programında tarih/saat değiştirebilir, aynı saate 2. ders ekleyebilir ve dersleri takas edebilir', async () => {
    const modToken = await loginAs('demo_mod'); // Dönem 1 moderatörü
    const studentToken = await loginAs('demo_ogrenci');

    // Term 1'deki ilk kursu bul veya ekle
    let term1Topics = db
      .prepare(
        'SELECT t.id, t.week_number, t.day_of_week, t.lesson_date, t.start_time, t.end_time FROM topics t JOIN courses c ON c.id = t.course_id WHERE c.term_id = 1 ORDER BY t.id ASC'
      )
      .all() as Array<{
      id: number;
      week_number: number;
      day_of_week: number;
      lesson_date: string;
      start_time: string;
      end_time: string;
    }>;

    if (term1Topics.length === 0) {
      const firstCreate = await request(app)
        .post('/api/curriculum/terms/1/topics')
        .set('Authorization', `Bearer ${modToken}`)
        .send({
          course_name: 'Anatomi',
          title: 'Üst Ekstremite Pleksusları',
          week_number: 1,
          lesson_date: '2026-04-06',
          start_time: '09:00',
          end_time: '10:00',
          lecture_hours: 1,
        });
      expect(firstCreate.status).toBe(201);
      term1Topics = [firstCreate.body.topic];
    }

    const topicAId = term1Topics[0].id;

    // Normal öğrenci ders programını değiştiremez (403)
    const forbidPatch = await request(app)
      .patch(`/api/curriculum/topics/${topicAId}/schedule`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ lesson_date: '2026-04-07', start_time: '14:00' });
    expect(forbidPatch.status).toBe(403);

    const forbidCreate = await request(app)
      .post('/api/curriculum/terms/1/topics')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ title: 'Yetkisiz Ders', course_name: 'Fizyoloji' });
    expect(forbidCreate.status).toBe(403);

    // Moderatör ilk dersin tarih ve saatini günceller
    const patchRes = await request(app)
      .patch(`/api/curriculum/topics/${topicAId}/schedule`)
      .set('Authorization', `Bearer ${modToken}`)
      .send({
        lesson_date: '2026-04-08',
        start_time: '10:30',
        end_time: '11:20',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.topic.lesson_date).toBe('2026-04-08');
    expect(patchRes.body.topic.start_time).toBe('10:30');
    expect(patchRes.body.topic.day_of_week).toBe(3); // 2026-04-08 Çarşamba

    // Moderatör aynı tarih ve saate 2. eşzamanlı ders ekler
    const concurrentCreate = await request(app)
      .post('/api/curriculum/terms/1/topics')
      .set('Authorization', `Bearer ${modToken}`)
      .send({
        course_name: 'Histoloji',
        title: 'Bağ Dokusu Pratiği (Grup B)',
        week_number: 1,
        lesson_date: '2026-04-08',
        start_time: '10:30',
        end_time: '11:20',
        lecture_hours: 1,
      });
    expect(concurrentCreate.status).toBe(201);
    const topicBId = concurrentCreate.body.topic.id;

    // İki farklı slottaki dersin saatini takas etmeden önce B'yi başka saate alıp takas test et
    await request(app)
      .patch(`/api/curriculum/topics/${topicBId}/schedule`)
      .set('Authorization', `Bearer ${modToken}`)
      .send({ lesson_date: '2026-04-09', start_time: '15:00', end_time: '15:50' });

    const swapRes = await request(app)
      .post('/api/curriculum/topics/swap-schedule')
      .set('Authorization', `Bearer ${modToken}`)
      .send({ topic_a_id: topicAId, topic_b_id: topicBId });
    expect(swapRes.status).toBe(200);

    const sylRes = await request(app).get('/api/curriculum/terms/1/syllabus');
    expect(sylRes.status).toBe(200);
    const updatedA = sylRes.body.topics.find((t: { id: number }) => t.id === topicAId);
    const updatedB = sylRes.body.topics.find((t: { id: number }) => t.id === topicBId);
    expect(updatedA.lesson_date).toBe('2026-04-09');
    expect(updatedA.start_time).toBe('15:00');
    expect(updatedB.lesson_date).toBe('2026-04-08');
    expect(updatedB.start_time).toBe('10:30');
  });

  it('-1 ve -2 kardeş dersler aynı ortak notu açar, okuma durumu senkronize olur ve ders sayısı değişmez', async () => {
    const modToken = await loginAs('demo_mod');
    const studentToken = await loginAs('demo_ogrenci');

    const beforeSyl = await request(app).get('/api/curriculum/terms/1/syllabus');
    expect(beforeSyl.status).toBe(200);
    const beforeCount = beforeSyl.body.topics.length;

    const createPart1 = await request(app)
      .post('/api/curriculum/terms/1/topics')
      .set('Authorization', `Bearer ${modToken}`)
      .send({
        course_name: 'Fizyoloji',
        title: 'Solunum Mekanikleri-1',
        week_number: 2,
        lesson_date: '2026-04-13',
        start_time: '09:00',
        end_time: '09:50',
        lecture_hours: 1,
      });
    expect(createPart1.status).toBe(201);
    const part1Id = createPart1.body.topic.id as number;

    const createPart2 = await request(app)
      .post('/api/curriculum/terms/1/topics')
      .set('Authorization', `Bearer ${modToken}`)
      .send({
        course_name: 'Fizyoloji',
        title: 'Solunum Mekanikleri-2',
        week_number: 2,
        lesson_date: '2026-04-13',
        start_time: '10:00',
        end_time: '10:50',
        lecture_hours: 1,
      });
    expect(createPart2.status).toBe(201);
    const part2Id = createPart2.body.topic.id as number;

    // 2. dersi açmak 1. dersin (kanonik) notunu getirir ve her iki kardeş ID'yi içerir
    const openPart2 = await request(app)
      .get(`/api/curriculum/topics/${part2Id}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(openPart2.status).toBe(200);
    expect(openPart2.body.topic.id).toBe(part1Id);
    expect(openPart2.body.topic.canonical_topic_id).toBe(part1Id);
    expect(openPart2.body.topic.sibling_topic_ids).toEqual([part1Id, part2Id]);

    // Birini okundu işaretleyince diğeri de okundu olur, toplam ders sayısı 2 artmış haliyle korunur
    const markRes = await request(app)
      .put(`/api/curriculum/topics/${part2Id}/progress`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ status: 'completed' });
    expect(markRes.status).toBe(200);
    expect(markRes.body.synced_topic_ids).toEqual([part1Id, part2Id]);

    const afterSyl = await request(app)
      .get('/api/curriculum/terms/1/syllabus')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(afterSyl.status).toBe(200);
    expect(afterSyl.body.topics.length).toBe(beforeCount + 2);

    const row1 = afterSyl.body.topics.find((t: { id: number }) => t.id === part1Id);
    const row2 = afterSyl.body.topics.find((t: { id: number }) => t.id === part2Id);
    expect(row1.progress_status).toBe('completed');
    expect(row2.progress_status).toBe('completed');
    expect(row1.canonical_topic_id).toBe(part1Id);
    expect(row2.canonical_topic_id).toBe(part1Id);
    expect(row1.sibling_topic_ids).toEqual([part1Id, part2Id]);
  });

  it('token kullanıcı sahipliği/sürümü doğrular, çıkışta geçersiz kılar, hesap kalıcı siler ve içerik bildirir', async () => {
    const adminToken = await loginAs('demo_admin');

    // Yeni kullanıcı kaydet
    const reg = await request(app).post('/api/auth/register').send({
      username: 'silinecek_ogrenci',
      password: 'parola-1234',
      selected_term_id: 4,
      kvkk_accepted: true,
    });
    expect(reg.status).toBe(201);
    const userId = reg.body.user.id as number;
    const token1 = reg.body.token as string;

    // Kullanıcı adı eşleşmeyen token reddedilir (kullanıcıya ait değil)
    const mismatchedToken = signToken(
      { userId, username: 'baska_kullanici', tv: 1 },
      'test-session-secret-only'
    );
    const mismatchMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${mismatchedToken}`);
    expect(mismatchMe.status).toBe(200);
    expect(mismatchMe.body.user).toBeNull();

    // Çıkış yapınca token_version artar ve eski token artık geçersiz olur
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token1}`);
    expect(logoutRes.status).toBe(200);

    const oldTokenMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token1}`);
    expect(oldTokenMe.status).toBe(200);
    expect(oldTokenMe.body.user).toBeNull();

    const oldTokenProtected = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${token1}`)
      .send({ password: 'parola-1234' });
    expect(oldTokenProtected.status).toBe(401);

    // Tekrar giriş yapıp kendi hesabını kalıcı silme
    const relogin = await request(app).post('/api/auth/login').send({
      username: 'silinecek_ogrenci',
      password: 'parola-1234',
    });
    expect(relogin.status).toBe(200);
    const token2 = relogin.body.token as string;

    const wrongDel = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${token2}`)
      .send({ password: 'yanlis-parola' });
    expect(wrongDel.status).toBe(401);

    const okDel = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${token2}`)
      .send({ password: 'parola-1234' });
    expect(okDel.status).toBe(200);

    const afterDelLogin = await request(app).post('/api/auth/login').send({
      username: 'silinecek_ogrenci',
      password: 'parola-1234',
    });
    expect(afterDelLogin.status).toBe(401);

    const afterDelMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token2}`);
    expect(afterDelMe.body.user).toBeNull();

    // İçerik bildirme (uyar-kaldır) ve admin tarafından çözme
    const reportRes = await request(app).post('/api/notes/reports').send({
      category: 'telif',
      target_ref: 'D4-GC Meme Hastalıkları Ek Not',
      reason: 'Slayt görselinin telif sebebiyle yayından kaldırılmasını talep ediyorum.',
      contact_note: 'bildirim@ornek.local',
    });
    expect(reportRes.status).toBe(201);
    const reportId = reportRes.body.id as number;

    const listReports = await request(app)
      .get('/api/admin/reports')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listReports.status).toBe(200);
    expect(listReports.body.reports.some((r: { id: number }) => r.id === reportId)).toBe(true);

    const resolveReport = await request(app)
      .patch(`/api/admin/reports/${reportId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved', admin_note: 'İçerik kaldırıldı.' });
    expect(resolveReport.status).toBe(200);
    expect(resolveReport.body.report.status).toBe('resolved');

    // Bozuk JSON gövdesi dosya yolu/stack trace sızdırmadan 400 döner
    const badJsonRes = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad-json');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.error).toBe('Geçersiz JSON isteği.');
  });

  it('TTS sesli okuma uç noktaları metni normalize edip önbellekli ses dosyası üretir ve sunar', async () => {
    const statusRes = await request(app).get('/api/tts/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.enabled).toBe(true);
    expect(statusRes.body.ready).toBe(true);
    expect(statusRes.body.engine).toBe('mock');

    const topicRow = db.prepare('SELECT id FROM topics ORDER BY id ASC LIMIT 1').get() as {
      id: number;
    };
    expect(topicRow?.id).toBeGreaterThan(0);

    const metaBefore = await request(app).get(`/api/tts/topics/${topicRow.id}/sections/ozet/meta`);
    expect(metaBefore.status).toBe(200);
    expect(metaBefore.body.empty).toBe(false);
    expect(['idle', 'ready']).toContain(metaBefore.body.status);

    const synthRes = await request(app)
      .post(`/api/tts/topics/${topicRow.id}/sections/ozet/synthesize`)
      .send();
    expect([200, 202]).toContain(synthRes.status);

    let audioUrl: string | undefined = synthRes.body.audioUrl;
    for (let i = 0; i < 20 && !audioUrl; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const poll = await request(app).get(`/api/tts/topics/${topicRow.id}/sections/ozet/meta`);
      if (poll.body.status === 'ready') {
        audioUrl = poll.body.audioUrl;
      }
    }
    expect(audioUrl).toBeTruthy();

    // İkinci sentez çağrısı önbellekten anında 200 ready dönmeli ve blok zaman damgalarını taşımalı
    const secondSynth = await request(app)
      .post(`/api/tts/topics/${topicRow.id}/sections/ozet/synthesize`)
      .send();
    expect(secondSynth.status).toBe(200);
    expect(secondSynth.body.status).toBe('ready');
    expect(secondSynth.body.audioUrl).toBe(audioUrl);
    expect(Array.isArray(secondSynth.body.blocks)).toBe(true);
    expect(secondSynth.body.blocks.length).toBeGreaterThan(0);
    expect(secondSynth.body.blocks[0]).toMatchObject({
      index: 0,
      startSec: expect.any(Number),
      endSec: expect.any(Number),
      markdown: expect.any(String),
    });

    const metaReady = await request(app).get(`/api/tts/topics/${topicRow.id}/sections/ozet/meta`);
    expect(metaReady.status).toBe(200);
    expect(metaReady.body.status).toBe('ready');
    expect(metaReady.body.blocks.length).toBe(secondSynth.body.blocks.length);

    // Konu özeti düzenlenince cacheKey yenilenmeli ve yeni sentez gerekebilmeli
    const oldCacheKey = metaReady.body.cacheKey as string;
    const origRow = db.prepare('SELECT summary FROM topics WHERE id = ?').get(topicRow.id) as {
      summary: string;
    };
    db.prepare("UPDATE topics SET summary = ?, updated_at = datetime('now') WHERE id = ?").run(
      `${origRow.summary}\n\n- Güncellenmiş klinik ek not.`,
      topicRow.id
    );
    const metaAfterEdit = await request(app).get(`/api/tts/topics/${topicRow.id}/sections/ozet/meta`);
    expect(metaAfterEdit.status).toBe(200);
    expect(metaAfterEdit.body.status).toBe('idle');
    expect(metaAfterEdit.body.cacheKey).not.toBe(oldCacheKey);

    const audioRes = await request(app).get(audioUrl!);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers['content-type']).toMatch(/^audio\//);

    // Öncelikli kuyruk: arka plan işi çalışırken yüksek öncelikli istek öne geçer
    const prioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gelengi-tts-prio-'));
    const prioService = new TtsService({
      port: 0,
      dataDir: prioDir,
      dbPath: path.join(prioDir, 'db.sqlite'),
      audioDir: path.join(prioDir, 'audio'),
      sessionSecret: 'test-only-secret-value-1234',
      logRetentionDays: 30,
      seedDemoData: false,
      transcriptionProvider: 'mock',
      openAiApiKey: '',
      localWhisperUrl: '',
      corsOrigin: '*',
      nodeEnv: 'test',
      ttsCacheDir: path.join(prioDir, 'cache'),
      ttsModelDir: path.join(prioDir, 'models'),
      ttsEngine: 'mock',
      ttsAudioFormat: 'wav',
      ttsNumThreads: 1,
      ttsSpeakerId: 0,
      ttsWorkerIdleMs: 60_000,
      ttsBgEnabled: false,
      ttsBgCpuThreshold: 50,
      ttsBgIntervalMs: 15_000,
    });
    const bgBlocks = splitMarkdownIntoBlocks('Arka plan metni.');
    const highBlocks = splitMarkdownIntoBlocks('Kullanıcı öncelikli metin.');
    const bgKey = prioService.buildCacheKey(bgBlocks);
    const highKey = prioService.buildCacheKey(highBlocks);

    prioService.enqueueSynthesis(bgKey, bgBlocks, 'background');
    const highSnap = prioService.enqueueSynthesis(highKey, highBlocks, 'high');
    expect(highSnap.priority).toBe('high');

    // Yüksek öncelikli iş hızlıca tamamlanmalı (arka plan iptal edilip geri bırakıldıktan sonra)
    let highReady = false;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 20));
      if (prioService.getCachedFile(highKey, 'wav')) {
        highReady = true;
        break;
      }
    }
    expect(highReady).toBe(true);
    prioService.dispose();
    fs.rmSync(prioDir, { recursive: true, force: true });

    // Path traversal / geçersiz dosya adı reddedilmeli
    const badCache = await request(app).get('/api/tts/cache/../../etc/passwd');
    expect([400, 404]).toContain(badCache.status);
    const badName = await request(app).get('/api/tts/cache/not-a-valid-hash.wav');
    expect(badName.status).toBe(400);
  });

  it('cihazlar arası kaldığın yer (okuma, RSVP, TTS ses) senkronizasyonunu alan bazlı LWW ile birleştirir', async () => {
    const topicRow = db.prepare('SELECT id FROM topics ORDER BY id ASC LIMIT 1').get() as {
      id: number;
    };

    const unauthList = await request(app).get('/api/notes/reading-progress');
    expect(unauthList.status).toBe(401);
    const unauthPut = await request(app)
      .put(`/api/notes/topics/${topicRow.id}/reading-progress`)
      .send({ lastTab: 'ozet' });
    expect(unauthPut.status).toBe(401);

    const token = await loginAs('demo_ogrenci');

    // Cihaz A: ozet sekmesinde %42 kaydırma konumu gönderir (t=2000)
    const devA = await request(app)
      .put(`/api/notes/topics/${topicRow.id}/reading-progress`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        lastTab: 'ozet',
        lastOpenedAt: 2000,
        scrollByTab: {
          ozet: { scrollY: 640, ratio: 0.42, updatedAt: 2000 },
        },
      });
    expect(devA.status).toBe(200);
    expect(devA.body.progress.scrollByTab.ozet.ratio).toBe(0.42);

    // Cihaz B: daha eski bir ozet kaydırması (t=1000) + daha yeni super sekmesi TTS konumu (t=3000) gönderir
    const devB = await request(app)
      .put(`/api/notes/topics/${topicRow.id}/reading-progress`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        lastTab: 'super',
        lastOpenedAt: 3000,
        scrollByTab: {
          ozet: { scrollY: 100, ratio: 0.1, updatedAt: 1000 },
        },
        ttsByTab: {
          super: { positionSec: 75.5, durationSec: 180, updatedAt: 3000 },
        },
      });
    expect(devB.status).toBe(200);
    expect(devB.body.progress.lastTab).toBe('super');
    expect(devB.body.progress.scrollByTab.ozet.ratio).toBe(0.42);
    expect(devB.body.progress.ttsByTab.super.positionSec).toBe(75.5);

    const single = await request(app)
      .get(`/api/notes/topics/${topicRow.id}/reading-progress`)
      .set('Authorization', `Bearer ${token}`);
    expect(single.status).toBe(200);
    expect(single.body.progress.scrollByTab.ozet.ratio).toBe(0.42);
    expect(single.body.progress.ttsByTab.super.positionSec).toBe(75.5);

    const listRes = await request(app)
      .get('/api/notes/reading-progress')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const hit = listRes.body.items.find((it: { topic_id: number }) => it.topic_id === topicRow.id);
    expect(hit).toBeTruthy();
    expect(hit.last_tab).toBe('super');
    expect(hit.progress.ttsByTab.super.positionSec).toBe(75.5);
  });

  it('cihazlar arası son ders senkronizasyonu saat farkına rağmen en son açılan konuyu öne taşır', async () => {
    const topics = db
      .prepare(
        `
        SELECT t.id, c.term_id
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        ORDER BY t.id ASC
        LIMIT 2
      `
      )
      .all() as Array<{ id: number; term_id: number }>;
    expect(topics.length).toBeGreaterThanOrEqual(2);

    const token = await loginAs('demo_ogrenci');

    // Cihaz A (saati ileri kalmış gibi davranan) 1. konuyu açar
    const firstPut = await request(app)
      .put(`/api/notes/topics/${topics[0].id}/reading-progress`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        lastTab: 'ozet',
        lastOpenedAt: Date.now() + 300_000,
      });
    expect(firstPut.status).toBe(200);
    const firstServerTs = firstPut.body.updated_at_ms as number;

    // Cihaz B (saati geri kalmış gibi davranan) daha sonra 2. konuyu açar
    const secondPut = await request(app)
      .put(`/api/notes/topics/${topics[1].id}/reading-progress`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        lastTab: 'super',
        lastOpenedAt: Date.now() - 300_000,
      });
    expect(secondPut.status).toBe(200);
    const secondServerTs = secondPut.body.updated_at_ms as number;
    expect(secondServerTs).toBeGreaterThanOrEqual(firstServerTs);

    const listRes = await request(app)
      .get('/api/notes/reading-progress')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items[0].topic_id).toBe(topics[1].id);
    expect(listRes.body.items[0].term_id).toBe(topics[1].term_id);
    expect(listRes.body.last_studied).toBeTruthy();
    expect(listRes.body.last_studied.topic_id).toBe(topics[1].id);
    expect(listRes.body.last_studied.term_id).toBe(topics[1].term_id);
  });

  it('TTS arkaplan zamanlayıcısı önbellek tamamlandığında tekrarlı tam tarama yapmaz ve güncellemede yeniden algılar', async () => {
    const miniDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gelengi-tts-bg-'));
    const miniDb = new Database(path.join(miniDir, 'mini.sqlite'));
    miniDb.exec(`
      CREATE TABLE terms (id INTEGER PRIMARY KEY, kind TEXT NOT NULL);
      CREATE TABLE courses (id INTEGER PRIMARY KEY, term_id INTEGER NOT NULL);
      CREATE TABLE topics (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        super_summary TEXT NOT NULL DEFAULT '',
        oral_summary TEXT NOT NULL DEFAULT '',
        oral_super_summary TEXT NOT NULL DEFAULT '',
        high_yield_traps TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      INSERT INTO terms (id, kind) VALUES (1, 'donem');
      INSERT INTO courses (id, term_id) VALUES (1, 1);
      INSERT INTO topics (id, course_id, summary, super_summary, updated_at)
      VALUES (1, 1, 'İlk test özet metni.', 'İlk süper özet metni.', '2026-01-01 00:00:00');
    `);

    const service = new TtsService({
      port: 0,
      dataDir: miniDir,
      dbPath: path.join(miniDir, 'mini.sqlite'),
      audioDir: path.join(miniDir, 'audio'),
      sessionSecret: 'test-secret-only-123456',
      logRetentionDays: 30,
      seedDemoData: false,
      transcriptionProvider: 'mock',
      openAiApiKey: '',
      localWhisperUrl: '',
      corsOrigin: '*',
      nodeEnv: 'test',
      ttsCacheDir: path.join(miniDir, 'tts-cache'),
      ttsModelDir: path.join(miniDir, 'tts-models'),
      ttsEngine: 'mock',
      ttsAudioFormat: 'wav',
      ttsNumThreads: 1,
      ttsSpeakerId: 0,
      ttsWorkerIdleMs: 60_000,
      ttsBgEnabled: true,
      ttsBgCpuThreshold: 100,
      ttsBgIntervalMs: 15_000,
    });

    try {
      const waitIdle = async () => {
        for (let i = 0; i < 60; i++) {
          const st = service.getBackgroundStatus();
          if (!st.activePriority && st.bgQueueLength === 0 && st.highQueueLength === 0) return;
          await new Promise((r) => setTimeout(r, 20));
        }
      };

      // İlk iki bölüm sırayla kuyruğa alınmalı
      const outcomes: string[] = [];
      for (let i = 0; i < 6; i++) {
        await waitIdle();
        const res = await service.tickBackgroundSchedulerNow(miniDb);
        outcomes.push(res);
        if (res === 'idle_cached') break;
      }
      expect(outcomes).toContain('enqueued');
      expect(outcomes[outcomes.length - 1]).toBe('idle_cached');
      expect(service.getBackgroundStatus().allCached).toBe(true);

      const scanCountAfterWarm = service.getBackgroundScanCount();
      // Tekrarlı tickler hiçbir ek markdown normalizasyon/taraması yapmamalı
      const idle1 = await service.tickBackgroundSchedulerNow(miniDb);
      const idle2 = await service.tickBackgroundSchedulerNow(miniDb);
      expect(idle1).toBe('idle_cached');
      expect(idle2).toBe('idle_cached');
      expect(service.getBackgroundScanCount()).toBe(scanCountAfterWarm);

      // Konu güncellendiğinde yeni sürüm algılanıp tekrar kuyruğa alınmalı
      miniDb
        .prepare("UPDATE topics SET summary = ?, updated_at = '2026-01-02 00:00:00' WHERE id = 1")
        .run('Güncellenmiş yeni test özet metni.');
      const afterEdit = await service.tickBackgroundSchedulerNow(miniDb);
      expect(afterEdit).toBe('enqueued');
      expect(service.getBackgroundScanCount()).toBeGreaterThan(scanCountAfterWarm);
    } finally {
      service.dispose();
      miniDb.close();
      fs.rmSync(miniDir, { recursive: true, force: true });
    }
  });

  it('sözlü özet kısaltma sözlüğünü ayrıştırır ve aynı dersteki diğer konulara öncelik sırasıyla birleştirir', async () => {
    const parsed = extractAbbreviationsFromMarkdown(`
# Konu
Metin burada.

### Kısaltmalar Sözlüğü
- **BT:** Bilgisayarlı tomografi
- **BUN:** Kan üre azotu (*Blood Urea Nitrogen*)
- **MR / MRI:** Manyetik rezonans görüntüleme
- **BRCA / BRCA1:** Meme kanseri geni
- **A:** Tek harfli gürültülü kayıt atlanmalı
- **IFN-alfa / -beta:** Kısa sonek atlanmalı
- **123:** Sadece sayı atlanmalı
`);
    expect(parsed.BT).toBe('Bilgisayarlı tomografi');
    expect(parsed.BUN).toBe('Kan üre azotu (Blood Urea Nitrogen)');
    expect(parsed.MR).toBe('Manyetik rezonans görüntüleme');
    expect(parsed.MRI).toBe('Manyetik rezonans görüntüleme');
    expect(parsed.BRCA).toBe('Meme kanseri geni');
    expect(parsed.BRCA1).toBe('Meme kanseri geni');
    expect(parsed['IFN-alfa']).toBe('Kısa sonek atlanmalı');
    expect(parsed['-beta']).toBeUndefined();
    expect(parsed.A).toBeUndefined();
    expect(parsed['123']).toBeUndefined();

    // Aynı derste kardeş (-1/-2) olmayan iki konu ve farklı derste bir konu bul
    const pair = db
      .prepare(
        `
        SELECT t1.course_id AS course_id, t1.id AS t1, t2.id AS t2
        FROM topics t1
        JOIN topics t2 ON t2.course_id = t1.course_id AND t2.id > t1.id
        WHERE t1.title NOT LIKE '%-1' AND t1.title NOT LIKE '%-2'
          AND t2.title NOT LIKE '%-1' AND t2.title NOT LIKE '%-2'
        LIMIT 1
      `
      )
      .get() as { course_id: number; t1: number; t2: number } | undefined;
    expect(pair).toBeTruthy();

    const otherTopic = db
      .prepare('SELECT id FROM topics WHERE course_id != ? ORDER BY id ASC LIMIT 1')
      .get(pair!.course_id) as { id: number } | undefined;
    expect(otherTopic).toBeTruthy();

    const orig1 = db.prepare('SELECT oral_summary, updated_at FROM topics WHERE id = ?').get(pair!.t1) as {
      oral_summary: string;
      updated_at: string;
    };
    const orig2 = db.prepare('SELECT oral_summary, updated_at FROM topics WHERE id = ?').get(pair!.t2) as {
      oral_summary: string;
      updated_at: string;
    };
    const origOther = db
      .prepare('SELECT oral_summary, updated_at FROM topics WHERE id = ?')
      .get(otherTopic!.id) as { oral_summary: string; updated_at: string };

    try {
      db.prepare("UPDATE topics SET oral_summary = ?, updated_at = '2026-12-24 10:00:00' WHERE id = ?").run(
        '### Kısaltmalar Sözlüğü\n- **ZZTEST:** Ders ortak açılımı\n- **CO:** Kardiyak debi',
        pair!.t1
      );
      db.prepare("UPDATE topics SET oral_summary = ?, updated_at = '2026-12-24 10:00:01' WHERE id = ?").run(
        '### Kısaltmalar Sözlüğü\n- **CO:** Karbonmonoksit\n- **QQTEST:** İkinci konu açılımı',
        pair!.t2
      );
      db.prepare("UPDATE topics SET oral_summary = ?, updated_at = '2026-12-24 10:00:02' WHERE id = ?").run(
        '### Kısaltmalar Sözlüğü\n- **OTHERCRS:** Başka ders kısaltması',
        otherTopic!.id
      );
      clearCourseAbbreviationsCache();

      const res1 = await request(app).get(`/api/curriculum/topics/${pair!.t1}`);
      expect(res1.status).toBe(200);
      expect(res1.body.topic.abbreviations.ZZTEST).toBe('Ders ortak açılımı');
      expect(res1.body.topic.abbreviations.QQTEST).toBe('İkinci konu açılımı');
      // Açık konunun kendi tanımı öncelikli olmalı
      expect(res1.body.topic.abbreviations.CO).toBe('Kardiyak debi');
      // Farklı dersin kısaltması sızmamalı
      expect(res1.body.topic.abbreviations.OTHERCRS).toBeUndefined();

      const res2 = await request(app).get(`/api/curriculum/topics/${pair!.t2}`);
      expect(res2.status).toBe(200);
      expect(res2.body.topic.abbreviations.ZZTEST).toBe('Ders ortak açılımı');
      expect(res2.body.topic.abbreviations.CO).toBe('Karbonmonoksit');
      expect(res2.body.topic.abbreviations.OTHERCRS).toBeUndefined();
    } finally {
      db.prepare('UPDATE topics SET oral_summary = ?, updated_at = ? WHERE id = ?').run(
        orig1.oral_summary,
        orig1.updated_at,
        pair!.t1
      );
      db.prepare('UPDATE topics SET oral_summary = ?, updated_at = ? WHERE id = ?').run(
        orig2.oral_summary,
        orig2.updated_at,
        pair!.t2
      );
      db.prepare('UPDATE topics SET oral_summary = ?, updated_at = ? WHERE id = ?').run(
        origOther.oral_summary,
        origOther.updated_at,
        otherTopic!.id
      );
      clearCourseAbbreviationsCache();
    }
  });
});
