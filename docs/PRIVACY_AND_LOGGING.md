# Gizlilik, Kişisel Veri Politikası ve Basit Loglama

Gelengi açık kaynak olarak yayımlanacak şekilde tasarlanmıştır ve kişisel veri toplamayı en aza indirir.

## Toplanmayan Veriler
- E-posta adresi, telefon numarası, ad-soyad veya öğrenci numarası istenmez ve tutulmaz.
- Üniversite veya fakülte adı kod tabanında yer almaz.
- Denetim kayıtlarında (`audit_logs`) IP adresi, User-Agent veya konum bilgisi kaydedilmez.

## Hesap Güvenliği
- Giriş için yalnızca kullanıcı adı ve şifre kullanılır.
- Şifreler Node.js `crypto.scryptSync` ve kullanıcı başına 16 bayt rastgele salt ile `scrypt:<salt>:<hash>` biçiminde saklanır.
- Oturum belirteçleri HMAC-SHA256 ile imzalanır ve HTTP-only çerez olarak gönderilir.
- Anonim kullanıcılar giriş yapmadan konuları okuyabilir, ilerleme ve flashcard tekrarlarını tarayıcı `localStorage` üzerinde tutabilir.

## Basit Olay Kaydı (Audit Log)
`audit_logs` tablosu yalnız moderasyon ve sistem bütünlüğü için şu alanları kaydeder:
- `timestamp`: İşlem zamanı
- `action`: Olay adı (ör. `proposal.approved`, `flashcard.verify_verified`, `moderation.role_assigned`)
- `actor_id` / `actor_role`: Varsa işlemi yapan kullanıcı kimliği ve rolü (`anonim`, `ogrenci`, `qa_checker`, `moderator`, `admin`)
- `target_type` / `target_id`: Etkilenen kayıt türü ve numarası
- `status`: `ok` veya `denied`

Eski kayıtlar uygulama açılışında ve günlük zamanlayıcıyla `LOG_RETENTION_DAYS` (varsayılan 90 gün) süresini aştığında otomatik silinir.
