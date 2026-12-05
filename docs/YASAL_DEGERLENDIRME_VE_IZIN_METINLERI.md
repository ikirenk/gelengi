# Gelengi Hukuki Uyum Değerlendirmesi, KVKK Aydınlatma ve İzin Taslakları

> **Yasal Uyarı / Sorumluluk Reddi:** Bu doküman bilgilendirme ve ön uyumluluk kontrolü niteliğinde taslak çalışmadır; kesin hukuki görüş veya avukatlık danışmanlığı yerine geçmez. Uygulamayı fakülte/öğrenci topluluğu çapında yayına almadan önce bir bilişim/KVKK hukukçusunun veya fakülte idari/hukuk biriminin nihai görüşünün alınması önerilir.

---

## 1. Türk Mevzuatı Açısından Uygulama Taraması

### A. 6698 Sayılı Kişisel Verilerin Korunması Kanunu (KVKK)
- **Mevcut Durum (Güçlü Yanlar):**
  - Uygulama kayıt sırasında e-posta, ad-soyad, TC kimlik no veya telefon numarası istemez; yalnızca **takma ad (`username`)** ve `scrypt` ile özetlenmiş şifre saklanır.
  - [PRIVACY_AND_LOGGING.md](PRIVACY_AND_LOGGING.md) doğrultusunda denetim kayıtları IP/kimlik bilgisi tutulmadan yalnızca işlem olayı düzeyinde saklanır; sunucu Stockholm/İsveç veya AB sınırlarında barındırılabilir.
  - Ancak dikkat edilmesi gereken 3 kritik KVKK noktası vardır:
    1. **Takma ad olsa bile "belirlenebilir kişi":** Öğrenci kendi adını/soyadını kullanıcı adı yaparsa veya IP adresi ters vekil (`Caddy`) loglarında yer alırsa KVKK m. 3 kapsamında **kişisel veri** işlenmiş sayılır.
    2. **Ses kayıtları ve serbest metin alanları:** Kullanıcının yüklediği ders ses kaydı veya "Ek Not" alanında üçüncü kişilerin (öğretim üyesi veya öğrenci) adı/sesi geçerse kişisel veri işlenmiş olur.
    3. **Yurt Dışı Sunucu (Stockholm VPS) — KVKK m. 9:** Veriler Türkiye dışındaki sunucuda tutulduğundan **açık rıza / standart sözleşme / aydınlatma yükümlülüğü** dikkate alınmalıdır. Mümkünse sunucu erişim loglarında IP anonimleştirilmeli (`Caddy` erişim logu kapalı tutulmalı) ve kayıt ekranına kısa **KVKK Aydınlatma ve Açık Rıza Onayı** eklenmelidir.

### B. Ses Kaydı Özelliği Kendi Başına Suç mu? (TCK m. 132–134, KVKK, FSEK)
**Önemli hukuki ayrım:**
- **Öğrencinin şahsi dinleme amacıyla izinli derste kendi cihazına not alması** ile **öğretim üyesinin açık rızası olmadan ders sesini kaydedip sunucuya yükleyerek başka öğrencilere açmak** hukuken tamamen farklıdır:
  1. **TCK m. 133 / m. 134 (Haberleşmenin Gizliliği ve Özel Hayatın Gizliliği):** Sınıf veya amfi içi ders "aleni olmayan konuşma" veya kişinin mesleki/icra alanı sayılabilir. Öğretim üyesinin bilgisi ve açık rızası olmadan sesi kaydedip platformda **başkalarıyla paylaşmak/yaymak** TCK m. 133/3 veya m. 134 kapsamında şikayet/ceza soruşturması riski doğurur.
  2. **5846 Sayılı FSEK (Fikir ve Sanat Eserleri Kanunu) m. 20–25 & m. 71:** Öğretim üyesinin dersi ve ders slaytları **ilim ve edebiyat eseri** sayılabilir. Eser sahibinin (öğretim üyesinin) izni olmadan ders anlatımının ses kaydını veya slaytların birebir metnini umuma yaymak telif hakkı ihlali riski taşır.
  3. **Kişisel Veri / Ses Verisi (KVKK):** Ders anlatan kişinin sesi doğrudan kişisel veridir; izinsiz işlenmesi ve sunucuya aktarılması KVKK ihlali oluşturur.

**Pratik Sonuç ve Öneri:**
- Ses kaydı özelliği **varsayılan olarak yalnızca izin alınan derslerde veya kullanıcının kendi kişisel not üretimi için (diğer kullanıcılara açık paylaşım olmadan)** kullanılmalıdır.
- Öğretim üyesinden veya Dekanlıktan yazılı onay alınmadan **toplu/paylaşımlı ders ses kaydı arşivi kurulmamalıdır**. Teknik olarak ya ses dosyası transkript sonrası sunucudan hemen silinmeli (sadece öğrencinin kendi kişisel özeti kalmalı) ya da canlı ortamda ses yükleme modülü izin alınana kadar kapalı tutulmalıdır.

### C. Ders Notu Özetleri ve Çıkmış Sorular (FSEK & Sınav Mevzuatı)
- **Öğrenci üretimi özgün özetler:** Öğrencilerin kaynaklardan çalışarak **kendi cümleleriyle** hazırladığı özetler telif ihlali oluşturmaz; ders slaytlarının veya ders kitaplarının **birebir kopyalanıp yapıştırılması** yerine özgün özet biçimi korunmalıdır.
- **Öğretim üyesi / kurum adları:** Uygulama ve GitHub deposu içinde öğretim üyesi adı, unvanı veya üniversite/hastane adı yer almaması (kişilik hakları ve KVKK açısından) doğru bir yaklaşımdır. Sözlü simülatöründe geçen soyadı alanı da öğrencinin sözlü hazırlığı dışında kişisel veri içermeyecek şekilde yalnızca yetkili erişime veya izin kapsamına bağlı tutulmalıdır.

### D. 5651 Sayılı İnternet Ortamında Yapılan Yayınların Düzenlenmesi Kanunu
- Öğrencilerin birbirine not/ek bilgi bırakabildiği ekran **yer sağlayıcı** sorumluluğu doğurur. Moderatör onay kuyruğu, şikayet/bildirim kanalı ve yasa dışı/telif ihlalli içeriği hızlıca kaldırabilme yetkisi (`Admin` / `Moderatör`) bulunması riski önemli ölçüde azaltır.

---

## 2. Dekanlıktan veya Hocalardan İzin Gerekiyor mu?

- **Yalnızca 5–10 yakın arkadaş arasında kapalı/davetiye (Test Modu)** ortamında kendi özetlerinizi ve çalışma kartlarınızı paylaşmak için ayrıca Dekanlık izni zorunlu değildir (yine de izinsiz ses kaydı ve telifli slayt kopyası paylaşılmamalıdır).
- **Fakülte geneline veya bir öğrenci kulübü (ör. bilimsel/akademik öğrenci topluluğu) adıyla resmi duyurulu platform olarak açılacaksa:**
  1. İlgili **Dekanlık / Eğitim Koordinatörlüğü / Topluluk Danışman Hocası** bilgilendirilip **yazılı oluru** alınmalıdır (aşağıda dilekçe taslağı var).
  2. Ders ses kaydı ve ders slaytı bazlı özet kullanımı için ilgili **Anabilim Dalı / Öğretim Üyelerinden** açık rıza alınmalıdır.

---

## 3. Hazır Taslak Metinler

### Taslak A — Uygulama İçi KVKK Aydınlatma ve Onay Metni (Kısa & Anlaşılır)

```text
GELENGİ KİŞİSEL VERİLERİN KORUNMASI AYDINLATMA METNİ (6698 SAYILI KVKK)

1. Veri Sorumlusu ve Amaç:
Gelengi, tıp öğrencilerinin ders tekrarı, flashcard ve sözlü hazırlık süreçlerini kolaylaştırmak amacıyla geliştirilmiş gönüllü bir eğitim platformudur.

2. İşlenen Veriler:
- Hesap açılışında yalnızca takma ad (kullanıcı adı), parola özeti (hash) ve seçilen dönem/staj bilgisi tutulur. E-posta, ad-soyad, T.C. kimlik veya telefon bilgisi istenmez.
- Çalışma ilerlemeniz (okunan konular, flashcard/sözlü tekrar aralıkları ve kişisel notlarınız) yalnızca hizmetin çalışması için saklanır.
- Kullanıcıların gerçek ad-soyadını takma ad olarak yazmaması önerilir.

3. Yurt Dışı Sunucu Bilgilendirmesi (KVKK m. 9):
Uygulama veritabanı yurt dışında (Avrupa Birliği bölgesi) barındırılan sunucuda tutulmaktadır. Hesap oluşturarak veya anonim dışı oturum açarak hesap/çalışma verilerinizin bu sunucuda işlenmesine ve barındırılmasına açık rıza vermiş olursunuz. Dilerseniz hiç hesap açmadan (anonim olarak, tüm veriler yalnız kendi cihazınızda kalacak şekilde) da kullanabilirsiniz.

4. Haklarınız ve Hesap Silme:
KVKK m. 11 kapsamındaki bilgi edinme, düzeltme ve verilerinizi sildirme taleplerinizi platform yöneticisine iletebilirsiniz; hesabınız Admin paneli üzerinden kalıcı olarak silinebilir.
```

---

### Taslak B — Dekanlık Başvuru Dilekçesi (Öğrenci Topluluğu / Eğitim Desteği Amaçlı)

```text
T.C.
[ÜNİVERSİTE ADI]
[TIP FAKÜLTESİ DEKANLIĞINA]

Konu: Öğrenci Topluluğu Bünyesinde Ücretsiz Ders Tekrar ve Sözlü Hazırlık Uygulaması (Gelengi) Hakkında İzin ve Bilgilendirme

Sayın Dekanım,

[Fakültemiz Dönem ... öğrencisi / ... Öğrenci Topluluğu üyesi] olarak, öğrencilerimizin teorik ve pratik derslere hazırlığını desteklemek, haftalık ders takibini kolaylaştırmak ve tamamen ücretsiz olarak kullanabilecekleri açık kaynaklı "Gelengi" isimli bir web/mobil çalışma platformu hazırlamış bulunmaktayız.

Platformumuzun temel çalışma esasları aşağıdadır:
1. Kişisel veri toplanmamaktadır: Üyelikte T.C. kimlik no, e-posta, telefon veya ad-soyad istenmez; anonim kullanım desteklenir.
2. Telif ve içerik güvenliği: Öğretim üyelerinin izni olmadan ham ders slaytları veya izinsiz ses kayıtları umuma açık biçimde paylaşılmamaktadır; içerikler yalnızca öğrencilerin kendi çalışma özetleri ve denetimli soru bankalarından oluşmaktadır.
3. Ticari amaç güdülmemektedir: Reklam, üyelik ücreti veya veri satışı kesinlikle yoktur.

Öğrenci topluluğumuz adı altında duyuruların yapılabilmesi, uygun görülen anabilim dallarının ders programlarının sisteme eklenebilmesi ve gerekli görüldüğü takdirde Akademik Danışman hocamızın koordinasyonuyla yürütülmesi hususunda izin ve olurlarınızı saygılarımla arz ederim.

Tarih: .... / .... / 202..
Ad Soyad: [................]
Öğrenci No / Dönem: [................]
İletişim: [................]
İmza:
```

---

### Taslak C — Öğretim Üyeleri / Anabilim Dalı İçin Ders Özeti & Ses Kaydı İzin Formu

```text
DERS NOTU ÖZETİ VE/VEYA SES KAYDI KULLANIM İZİN METNİ

Sayın [Anabilim Dalı / Öğretim Üyesi Unvanı ve Adı],

Tıp öğrencileri arasında ücretsiz ve reklam içermeyen ders çalışma desteği olarak kullanılan "Gelengi" platformunda, derslerin verimini artırmak amacıyla yalnızca fakültemiz öğrencilerinin erişebileceği ders özeti ve (yalnızca izin verdiğiniz takdirde) ders içi anlatım dökümü hazırlanması planlanmaktadır.

Bu kapsamda:
[  ] Ders anlatımım sırasında şahsi çalışma/özet çıkarma amacıyla ses kaydı alınmasına ve yalnızca öğrencilerin metin özetine dönüştürülerek (ham ses dosyası üçüncü kişilere dağıtılmadan) paylaşılmasına izin veriyorum.
[  ] Ders notlarımdan/slaytlarımdan öğrencilerin kendi ifadeleriyle oluşturduğu özetlerin öğrenci çalışma platformunda paylaşılmasına izin veriyorum.
[  ] Sadece basılı/paylaşılan ders notlarından özet çıkarılmasına izin veriyorum; ses kaydı alınmasını uygun bulmuyorum.

Öğretim Üyesi Adı Soyadı: .................................
Anabilim Dalı: ...........................................
Tarih / İmza: ............................................
```
