import type Database from 'better-sqlite3';
import type { AppConfig } from '../config.js';
import { hashPassword } from '../utils/crypto.js';

export function ensureBootstrapAdmin(db: Database.Database, config: AppConfig): void {
  if (!config.adminUsername || !config.adminPassword) return;
  const existing = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(config.adminUsername) as { id: number } | undefined;

  let userId: number;
  if (!existing) {
    const hash = hashPassword(config.adminPassword);
    const defaultTerm =
      (db.prepare("SELECT id FROM terms WHERE code = 'D4-GC'").get() as { id: number } | undefined) ||
      (db.prepare('SELECT id FROM terms ORDER BY sort_order ASC, id ASC LIMIT 1').get() as
        | { id: number }
        | undefined);
    userId = Number(
      db
        .prepare('INSERT INTO users (username, password_hash, selected_term_id) VALUES (?, ?, ?)')
        .run(config.adminUsername, hash, defaultTerm?.id ?? null).lastInsertRowid
    );
  } else {
    userId = existing.id;
  }

  const hasAdmin = db
    .prepare("SELECT id FROM user_roles WHERE user_id = ? AND role = 'admin'")
    .get(userId);
  if (!hasAdmin) {
    db.prepare("INSERT OR IGNORE INTO user_roles (user_id, term_id, role) VALUES (?, NULL, 'admin')").run(
      userId
    );
  }
}

export function seedDatabaseIfEmpty(db: Database.Database): void {
  const existingTerms = db.prepare('SELECT COUNT(*) AS cnt FROM terms').get() as { cnt: number };
  if (existingTerms.cnt > 0) return;

  const tx = db.transaction(() => {
    // 1. Geliştirme / Başlangıç Hesapları (kişisel veri / e-posta içermez)
    const demoPass = hashPassword('gelengi-demo-123');
    const insertUser = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)');
    const adminId = Number(insertUser.run('demo_admin', demoPass).lastInsertRowid);
    const modId = Number(insertUser.run('demo_mod', demoPass).lastInsertRowid);
    const qa1Id = Number(insertUser.run('demo_qa1', demoPass).lastInsertRowid);
    const qa2Id = Number(insertUser.run('demo_qa2', demoPass).lastInsertRowid);
    const studentId = Number(insertUser.run('demo_ogrenci', demoPass).lastInsertRowid);

    // 2. Dönemler (1-2-3 Komite komite, sözlü yok) ve Stajlar (4-5 Staj staj, sözlü var)
    const insertTerm = db.prepare(
      'INSERT INTO terms (code, name, kind, sort_order) VALUES (?, ?, ?, ?)'
    );
    const d1k1Id = Number(insertTerm.run('D1-K1', 'Dönem 1 — Komite 1', 'donem', 1).lastInsertRowid);
    insertTerm.run('D2-K1', 'Dönem 2 — Komite 1', 'donem', 2);
    insertTerm.run('D3-K1', 'Dönem 3 — Komite 1', 'donem', 3);

    const gcTermId = Number(
      insertTerm.run('D4-GC', 'Dönem 4 — Genel Cerrahi Stajı', 'staj', 4).lastInsertRowid
    );
    db.prepare(
      "UPDATE terms SET exam_start_date = '2026-12-30', exam_end_date = '2026-12-31' WHERE id = ?"
    ).run(gcTermId);
    insertTerm.run('D4-DAH', 'Dönem 4 — Dahiliye Stajı', 'staj', 5);
    insertTerm.run('D4-PED', 'Dönem 4 — Pediatri Stajı', 'staj', 6);
    insertTerm.run('D4-KHD', 'Dönem 4 — Kadın Hastalıkları ve Doğum Stajı', 'staj', 7);
    insertTerm.run('D5-KBB', 'Dönem 5 — KBB Stajı', 'staj', 8);
    insertTerm.run('D5-GOZ', 'Dönem 5 — Göz Hastalıkları Stajı', 'staj', 9);

    // Varsayılan aktif staj: Genel Cerrahi
    db.prepare('UPDATE users SET selected_term_id = ?').run(gcTermId);

    // Roller
    const insertRole = db.prepare('INSERT INTO user_roles (user_id, term_id, role) VALUES (?, ?, ?)');
    insertRole.run(adminId, null, 'admin');
    insertRole.run(modId, d1k1Id, 'moderator');
    insertRole.run(modId, gcTermId, 'moderator');
    insertRole.run(qa1Id, gcTermId, 'qa_checker');
    insertRole.run(qa2Id, gcTermId, 'qa_checker');

    // 3. Genel Cerrahi Stajı Dersleri (diğer dönem ve stajlar boş bırakılır)
    const insertCourse = db.prepare(
      'INSERT INTO courses (term_id, name, color, sort_order) VALUES (?, ?, ?, ?)'
    );
    const cGenCerId = Number(insertCourse.run(gcTermId, 'Genel Cerrahi', '#0F6B5E', 1).lastInsertRowid);
    insertCourse.run(gcTermId, 'Çocuk Cerrahisi', '#2A6F97', 2);
    insertCourse.run(gcTermId, 'Plastik ve Rekonstrüktif Cerrahi', '#C87D32', 3);

    // 4. Başlangıç Konusu (Akut Apandisit)
    const insertTopic = db.prepare(`
      INSERT INTO topics (
        course_id, week_number, day_of_week, schedule_order, lecture_hours,
        start_time, end_time, requires_qr,
        title, summary, super_summary, oral_summary, oral_super_summary,
        is_high_yield, high_yield_traps
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const tApandisitId = Number(
      insertTopic.run(
        cGenCerId,
        1,
        1,
        1,
        2,
        '09:00',
        '10:50',
        1,
        'Akut Apandisit',
        `### Klinik Seyir\nPeriumbilikal künt ağrı ile başlar, iştahsızlık ve bulantı eklenir, 12-24 saat içinde sağ alt kadrana (McBurney noktası) yerleşir.\n\n### Görüntüleme ve Tedavi\nÇocuk ve gebede ilk tercih USG, erişkinde kesinleştirmek için BT. Tedavisi apendektomidir.`,
        `- Klasik sıra: Göbek çevresi ağrı -> iştahsızlık -> sağ alt kadran ağrısı -> kusma.\n- Gebede en sık cerrahi acil; ilk tetkik USG.`,
        `Sözlüde ağrı-kusma sırası, retroçekal apandisitte psoas belirtisi ve gebede yaklaşım sorulur.`,
        `MANTRELS skoru. Gebede ilk tetkik USG. Önce ağrı sonra kusma.`,
        1,
        `1) Retroçekal apandisitte karın ön duvarı bulgusu silik olabilir.\n2) Perforasyonda ağrı kısa süre azalıp yaygın peritonite döner.`
      ).lastInsertRowid
    );

    db.prepare('INSERT INTO topic_progress (user_id, topic_id, status) VALUES (?, ?, ?)').run(
      studentId,
      tApandisitId,
      'completed'
    );

    // 5. Genel Cerrahi Yazılı Çıkmışları Destesi + Başlangıç Kartı
    const deckGcId = Number(
      db
        .prepare(
          'INSERT INTO decks (term_id, course_id, topic_id, name, description) VALUES (?, ?, ?, ?, ?)'
        )
        .run(
          gcTermId,
          cGenCerId,
          null,
          'Genel Cerrahi Yazılı Çıkmışları',
          'Genel Cerrahi, Çocuk Cerrahisi ve Plastik Cerrahi yazılı çıkmış soruları'
        ).lastInsertRowid
    );

    db.prepare(
      `
      INSERT INTO flashcards (
        deck_id, topic_id, front, back, explanation, source_type, exam_year,
        exam_period, similar_to_period, is_high_yield, answer_status, verified_by, verified_at, verification_note, created_by
      ) VALUES (?, ?, ?, ?, ?, 'cikmis', 2025, '25-26A', '', 1, 'verified', ?, datetime('now'), 'Başlangıç örneği', ?)
    `
    ).run(
      deckGcId,
      tApandisitId,
      'Akut apandisit gelişimindeki temel başlatıcı mekanizma nedir?',
      'Apendiks lümeninin obstrüksiyonu',
      'Fekalit veya lenfoid hiperplazi ile lümen tıkanır; mukus birikimi intraluminal basıncı artırır, venöz ve arteryel dolaşım bozulur.',
      modId,
      modId
    );

    // 6. Başlangıç Sözlü Sorusu (Genel Cerrahi Stajı)
    db.prepare(
      `
      INSERT INTO oral_questions (
        term_id, course_id, topic_id, prompt, follow_up, expected_points_json, model_answer, difficulty, is_high_yield
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'orta', 1)
    `
    ).run(
      gcTermId,
      cGenCerId,
      tApandisitId,
      '22 yaşında hasta göbek çevresinde başlayan ve sağ alt kadrana yerleşen ağrı ile geldi. İlk muayene bulguların ve tanı yaklaşımın nedir?',
      'Hasta 26 haftalık gebe olsaydı yaklaşımın nasıl değişirdi?',
      JSON.stringify([
        'McBurney hassasiyeti ve rebound',
        'Rovsing, psoas, obturator bulguları',
        'Alvarado skoru',
        'Gebede apendiks yukarı-sağa yer değiştirir, ilk tercih USG',
      ]),
      'Sağ alt kadranda hassasiyet/rebound ve Alvarado skoru değerlendirilir. Gebede ilk tercih radyasyonsuz USG olur.',
      );

    // 7. Sınav Sonrası Soru Toplama Oturumu (Genel Cerrahi)
    db.prepare('INSERT INTO exam_sessions (term_id, title, exam_date) VALUES (?, ?, ?)').run(
      gcTermId,
      'Genel Cerrahi Staj Sonu Sınavı',
      '2026-03-20'
    );
  });

  tx();
}
