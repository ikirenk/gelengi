# Gelengi Mimari ve Modülerlik Rehberi

Gelengi iki parçalı bir uygulamadır:
- **backend/**: Express, TypeScript ve `better-sqlite3` tabanlı API sunucusu. Production modunda derlenmiş `frontend/dist` dosyalarını da servis eder.
- **frontend/**: React, Vite ve Tailwind CSS ile yazılmış PWA arayüzü.

## Dizin Yapısı

```
backend/src/
  config.ts          Ortam değişkenleri
  app.ts             Express uygulaması ve statik PWA sunumu
  db/
    schema.ts        SQLite tablo tanımları
    connection.ts    WAL modu ve foreign key ayarları
    seed.ts          Örnek tıp verileri (SEED_DEMO_DATA=true iken)
  middleware/
    auth.ts          HMAC oturum doğrulama ve rol kontrolleri
  modules/
    registry.ts      Tüm API modüllerinin bağlandığı merkez
    auth/            Kullanıcı adı + şifre (e-postasız)
    curriculum/      Dönem, staj, ders programı, konular, konu takibi
    notes/           Konu altı ek bilgiler
    audio/           Ses kaydı yükleme ve pluggable transkript/özet
    proposals/       Not ve sözlü değişiklik talepleri + moderatör onayı
    flashcards/      Desteler, SM-2 tekrar, QA kontrol, Anki/CSV/JSON/MD dışa aktarma
    oral/            Sözlü soruları ve simülatör puanlaması
    highyield/       Sınav öncesi hızlı özet ve tuzaklar
    harvest/         Sınav sonrası soru toplama, benzerlik gruplama, flashcarda çevirme
    features/        Özellik talepleri ve oylama
    moderation/      1 moderatör + en fazla 3 farklı kontrol ekibi yönetimi
    audit/           Kişisel veri içermeyen basit olay kayıtları
```

## 3 Adımda Yeni Modül Ekleme

1. `backend/src/modules/<yeni_modul>/index.ts` dosyasını oluşturup `createXRouter(ctx: ModuleContext): Router` fonksiyonunu export edin.
2. `backend/src/modules/registry.ts` içindeki `MODULE_REGISTRY` dizisine `{ name, mountPath, createRouter }` satırını ekleyin.
3. Gerekliyse `backend/src/db/schema.ts` dosyasına yeni tabloyu ekleyin (`CREATE TABLE IF NOT EXISTS`). Arayüz tarafında `frontend/src/modules/` içine yeni sayfa bileşenini koyup `App.tsx` içindeki `navItems` listesine bağlayın.
