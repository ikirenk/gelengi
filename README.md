# Gelengi

Tıp öğrencileri için modüler ders çalışma, çıkmış doğrulama, flashcard tekrar ve sözlü prova uygulaması (PWA).

## Özellikler

- **PWA (Android ve iOS) ve İlk Kurulum Rehberi:** Ana ekrana uygulama olarak eklenebilir; ilk girişte Android (Chrome) ve iOS (Safari) için adım adım kurulum yönergeleri gösterilir. Service Worker (`sw.js`, `gelengi-v2`) HTML ve API isteklerini *network-first*, statik varlıkları önbellekli çalıştırır.
- **Ders Programı, QR Yoklama ve Özetler:** Haftalık program tarih ve ders saatleriyle takip edilir; ders başlamadan önce ve ders süresince **QR Yoklama Hatırlatması** tarayıcı/PWA bildirimi gönderir. Her konunun altında **Özet**, **Süper Özet**, **Sözlü Özet / Süper Özet** ve **Sınav Tuzakları** yer alır.
- **CSV ve PDF Ders Programı İçe Aktarma:** Yetkili moderatör ve adminler uygulama içinden CSV ders programı yükleyebilir veya AI dönüştürme promptu ile haftalık programı şablona uyarlayabilir.
- **Flashcardlar ve Performanslı Çalışma:**
  - Çıkmış kartlarda yıl (`24-25`) ve benzerlik (`25-26A Benzeri`) rozetleri yer alır; kontrol ekibince `Kontrol Edildi` veya `Tartışmalı` işaretlenebilir.
  - Çalışma ekranı başlangıçta 5'erli paketler çeker (sonraki kartlar arka planda yüklenir); kart listesi 5'erli sayfalanır.
  - Varsayılan açık gelen **"Yalnızca tamamladığım (Notunu Okudum) konuları sor"** filtresi kardeş konuları (`-1`/`-2`, `-I`/`-II`) da kapsar; istenirse tüm konu havuzu açılabilir.
  - Sorunun üzerinden doğrudan **Konu Özetine Git** düğmesiyle ilgili dersin özetine geçilebilir.
  - Anki (`.apkg`) paketi yükleme ve ilerlemeli dışa aktarım (Anki TSV, CSV, JSON, Markdown) desteklenir.
- **Sözlü Simülatörü (Yalnızca Dönem 4–5 Stajları):** Süreli sözlü provası, takip soruları, SM-2 aralıklı tekrar, soyad bazlı hoca filtresi/rozeti ve konuya hızlı geçiş içerir.
- **Katlanabilir High-Yield ve Soru Toplama:** Son gece hızlı tarama ekranında konular açılır-kapanır satırlar halinde listelenir; sınav çıkışı hatırlanan sorular benzerlik gruplamasıyla toplanıp flashcarda dönüştürülür.
- **Ek Bilgiler, Roller ve Admin Paneli:** Her dönem veya stajda 1 moderatör ve en fazla 3 çıkmış kontrol ekibi bulunur. E-posta veya kişisel bilgi istenmez; yalnız kullanıcı adı ve `scrypt` şifre özeti tutulur, cihazlar 180 gün kalıcı oturumla hatırlanır.

## Hızlı Başlangıç (Yerel Geliştirme)

```bash
npm --prefix backend install
npm --prefix frontend install

# Terminal 1 (API: http://localhost:3001)
npm run dev:backend

# Terminal 2 (Arayüz: http://localhost:5173)
npm run dev:frontend
```

### Yerel Test Hesapları
`SEED_DEMO_DATA=true` ile ilk açılışta yalnız yerel geliştirme için örnek hesaplar oluşturulur (şifre: `gelengi-demo-123`):
- `demo_admin` (yönetici)
- `demo_mod` (dönem/staj moderatörü)
- `demo_qa1`, `demo_qa2` (çıkmış kontrol ekibi)
- `demo_ogrenci` (öğrenci hesabı)

Canlı sunucuda `.env` içinde `SEED_DEMO_DATA=false` yapın, `ADMIN_USERNAME` ve `ADMIN_PASSWORD` değerlerini tanımlayın.

## Yeni Kurul / Staj Ekleme

Yeni bir komite (`donem`) veya staj (`staj`) eklemek için uygulama kodunu değiştirmeniz gerekmez:

1. **Admin Paneli** üzerinden yeni dönem/stajı ve dersleri açın.
2. **Ders Programı** sekmesinden Gelengi formatındaki `.csv` programını yükleyin ([DERS_PROGRAMI_CSV_PROMPT.md](docs/DERS_PROGRAMI_CSV_PROMPT.md)).
3. **Flashcard** sekmesinden Anki (`.apkg`) veya JSON paketlerini içeri aktarın (`DonemX::Kurul::Ders::Konu_Adi` etiketleriyle otomatik eşleşir).
4. PDF ders notlarından yalnızca düz metin (`pdftotext`) çıkarıp özet JSON'larını veritabanına yükleyin; staj ise sözlü sorularını ekleyin.

Tüm aşamalar, veri biçimleri ve canlıya aktarma komutları için [Yeni Kurul / Staj İçerik Ekleme ve Yayın Pipeline'ı](docs/YENI_KURUL_VE_ICERIK_PIPELINE.md) dokümanını inceleyin.

## Test, Derleme ve GitHub CI

```bash
npm test
npm run build
```

- Depoda [.github/workflows/ci.yml](.github/workflows/ci.yml) iş akışı bulunur. `main`/`master` dallarına gönderilen her değişiklikte ham içerik/veritabanı sızıntı kontrolü (`dontuploadtestdata/`, `data/*.sqlite*`, `backups/`, `.env`), `npm test` ve `npm run build` otomatik çalıştırılır.
- **Yayın öncesi not:** Ham ders PDF'leri, `.apkg` paketleri ve yerel `data/gelengi.sqlite` `.gitignore` ile hariç tutulur; repoya gönderilmemelidir.

## Dokümanlar

- [Yeni Kurul / Staj İçerik Pipeline'ı](docs/YENI_KURUL_VE_ICERIK_PIPELINE.md)
- [Ders Programı CSV Dönüştürme Promptu](docs/DERS_PROGRAMI_CSV_PROMPT.md)
- [Özellik Anketi](docs/OZELLIK_ANKETI.md)
- [Mimari ve Modül Ekleme](docs/ARCHITECTURE.md)
- [Gizlilik ve Basit Loglama](docs/PRIVACY_AND_LOGGING.md)
- [Kurulum ve Otomatik Yedekleme](docs/BACKUP_AND_DEPLOY.md)
- [Katkı Rehberi](CONTRIBUTING.md)
