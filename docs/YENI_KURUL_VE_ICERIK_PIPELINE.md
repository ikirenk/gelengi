# Yeni Kurul / Staj İçerik Ekleme ve Yayın Pipeline'ı

Bu rehber, Gelengi'ye yeni bir komite (**Dönem 1–3**) veya staj (**Dönem 4–5**) eklerken izlenecek adımları baştan sona açıklar. Normal dönem/staj eklemelerinde uygulama koduna dokunulmaz; tüm içerik Admin paneli, CSV/.apkg yükleyicileri ve veritabanı üzerinden yönetilir.

```mermaid
flowchart LR
    A["1. Kurul / Staj Aç (Admin Paneli)"] --> B["2. Ders Programı (PDF -> CSV)"]
    B --> C["3. Çıkmış Flashcard (.apkg -> Desteler)"]
    C --> D["4. Ders Özetleri (pdftotext -> JSON -> SQLite)"]
    D --> E["5. Sözlü Bankası (Stajlar İçin CSV + Soyad)"]
    E --> F["6. Gizlilik Kontrolü & Sunucu Yayını"]
```

---

## 1. Kurul veya Staj Oluşturma

Admin hesabıyla **Admin** sekmesinden yeni dönemi tanımlayın:

- **Dönem 1–3 Komiteleri:** Türü `donem` seçin. Sözlü simülatörü ve sözlü özetleri bu türde gizli kalır.
- **Dönem 4–5 Stajları:** Türü `staj` seçin. Sözlü simülatörü, sözlü SM-2 tekrarı ve sözlü özetleri aktif olur.
- Her dönem/staja en fazla **1 moderatör** ve moderatörden farklı en fazla **3 çıkmış kontrol ekibi** üyesi atayın.

---

## 2. Ders Programı İçe Aktarma (CSV)

1. Fakültenin haftalık ders programını (PDF veya Excel) [DERS_PROGRAMI_CSV_PROMPT.md](DERS_PROGRAMI_CSV_PROMPT.md) içindeki hazır komutla Gelengi CSV biçimine çevirin.
2. Zorunlu CSV sütunları:
   ```text
   week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield
   ```
3. **Kurallar:**
   - Vizit, öğle arası, bağımsız öğrenme, danışman saati, telafi, resmi tatil ve küçük grup pratiklerini satır olarak almayın.
   - Öğretim üyesi isimlerini ve unvanlarını (`Prof.`, `Doç.`, `Dr.`) başlığa eklemeyin.
   - Aynı gün art arda işlenen aynı başlıklı ders saatlerini tek satırda birleştirin (ör. `08:30–10:15`, `lecture_hours=2`).
4. Uygulamada **Ders Programı → CSV Ders Programı İçe Aktar** (veya Admin Paneli) üzerinden dosyayı yükleyin. Tarih (`YYYY-MM-DD`) ve saatler girildiğinde **QR Yoklama Hatırlatıcısı** otomatik çalışır.

> **Not:** Haftalık PDF tablosu `pdftotext -bbox` çıktısıyla otomatik ayrıştırılacaksa [extractTimetable.py](../backend/src/scripts/extractTimetable.py) scripti örnek alınabilir.

---

## 3. Çıkmış Flashcard Paketi (`.apkg`) Yükleme

1. Flashcard sekmesinde ilgili ders destesini seçin (veya ders bazlı desteler oluşturun) ve **Anki (`.apkg`) Yükle** düğmesini kullanın.
2. Desteklenen etiket ve deste adlandırma kuralları:
   - **Dönem / Benzerlik Etiketi:** `24-25`, `25-26A` (çıkmış rozeti) veya `25-26Aai`, `23-24Ai`, `2024-2025 Benzeri` (benzer rozeti).
   - **Hiyerarşik Konu Etiketi:** `DonemX::KurulVeyaStaj::Ders_Adi::Konu_Adi` yapısındaki etiketler ders programındaki konu adıyla eşleşir.
   - **İki Parçalı Dersler:** Başlığının sonunda `-1` / `-2` veya `-I` / `-II` olan konular kardeştir; öğrenci bir parçayı **Notunu Okudum** işaretlediğinde aynı kök konuya bağlı tüm kartlar "Yalnızca tamamladığım konuları sor" filtresine dahil edilir.

---

## 4. Ders Notu Özetlerini Üretme (Görselsiz Düz Metin)

Ders slaytlarında ve PDF'lerinde bulunan ameliyat veya hasta fotoğrafları nedeniyle PDF dosyasını doğrudan modele vermek yerine **yalnızca düz metni** çıkarın:

```bash
pdftotext ders_notu.pdf -
```

Her konu için üretilecek yapılandırılmış alanlar:
- `summary`: Sınavda sorulabilecek tanım, sınıflama, sayısal eşik, patofizyoloji, tanı ve tedavi adımlarını içeren düzenli Markdown ders özeti.
- `super_summary`: Son gece tekrarı için 6–10 maddelik kısa özet.
- `high_yield_traps`: Sık karıştırılan 2–4 ayırıcı nokta / sınav tuzağı.

**Token tasarrufu kuralı:** Tüm dersleri tek bir uzun sohbette özetlemek yerine her PDF'i kendi kısa bağlamında (`JSON` olarak `dontuploadtestdata/generated_summaries/<slug>.json` altına) ürettirip veritabanındaki konuların `summary`, `super_summary` ve `high_yield_traps` alanlarına toplu aktarın. İlerideki yüklemelerde tekrar kullanılmak üzere aynı klasörden otomatik okunur.

---

## 5. Sözlü Soruları (Yalnızca Dönem 4–5 Stajları)

- Sözlü soruları [oral/index.ts](../backend/src/modules/oral/index.ts) üzerinden SM-2 aralıklı tekrarı ve süreli simülasyonu destekler.
- İsteğe bağlı olarak soruyu soran öğretim üyesi bilgisi **yalnızca soyad** (`examiner_surname`) biçiminde eklenebilir (ad ve unvan yazılmaz).
- Konuyla eşlenen her kart ve sözlü sorusu `topic_id` üzerinden **Konu Özetine Git** düğmesiyle doğrudan ilgili ders özetine bağlanır.

---

## 6. Gizlilik Kontrolü ve Yayın Öncesi Doğrulama

GitHub'a göndermeden veya sunucuya taşımadan önce şu kontrolleri çalıştırın:

1. **Ham veri ve sırların hariç tutulması:** `.gitignore` içinde `dontuploadtestdata/`, `data/`, `backups/` ve `.env` bulunduğu için ders PDF'leri, `.apkg` paketleri ve canlı SQLite veritabanı GitHub'a yüklenmez.
2. **İçerik taraması:** Veritabanında ve kaynak kodda üniversite, şehir ve öğretim üyesi unvanı/adı kalmadığını doğrulayın.
3. **WAL birleştirme (canlıya almadan önce):**
   ```bash
   sqlite3 data/gelengi.sqlite "PRAGMA wal_checkpoint(TRUNCATE);"
   ```
4. **Test ve derleme:**
   ```bash
   npm test && npm run build
   ```
5. **Canlı VPS güncellemesi:** Yeni içerik yalnızca veritabanında yer aldığı için [backup.sh](../scripts/backup.sh) / [restore.sh](../scripts/restore.sh) ile `gelengi.sqlite` dosyasını aktarmanız yeterlidir; kod değişikliği varsa `npm run build` sonrası servisi yeniden başlatın.

## GitHub Yayın Pipeline'ı

Bu depoda [.github/workflows/ci.yml](../.github/workflows/ci.yml) iş akışı bulunur. `main` / `master` dalına yapılan her `push` ve açılan her `pull_request` üzerinde otomatik olarak:

1. `dontuploadtestdata/`, `data/*.sqlite` veya `.env` dosyalarının depoya eklenmediğini denetler.
2. Backend ve frontend bağımlılıklarını temiz kurulumla yükler (`npm ci`).
3. `npm test` ile tüm API entegrasyon testlerini çalıştırır.
4. `npm run build` ile TypeScript tür denetimini ve Vite production derlemesini doğrular.
