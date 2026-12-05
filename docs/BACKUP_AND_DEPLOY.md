# Sunucu Kurulumu ve Otomatik Yedekleme Protokolü

## 1. Docker ile Kurulum

```bash
cp .env.example .env
# .env içinde SESSION_SECRET değerini güçlü rastgele bir metinle değiştirin:
# openssl rand -hex 32

docker compose -f deploy/docker-compose.yml up -d --build
```

Uygulama `3001` portunda çalışır, veritabanı ve ses kayıtları `./data` altında kalıcı olarak saklanır. Önüne Caddy veya Nginx ile HTTPS koymanız PWA kurulumu ve servis çalışanı (`sw.js`) için gereklidir.

## 2. Doğrudan Node.js ile Kurulum

```bash
npm --prefix frontend install && npm --prefix frontend run build
npm --prefix backend install && npm --prefix backend run build
PORT=3001 NODE_ENV=production DATA_DIR=./data SESSION_SECRET="$(openssl rand -hex 32)" npm --prefix backend start
```

## 3. Otomatik Yedekleme Protokolü

Yedekleme `scripts/backup.sh` betiği ile yapılır ve şu adımları izler:
1. SQLite WAL modunda çalışan `data/gelengi.sqlite` dosyasını `sqlite3 .backup` komutuyla sunucuyu durdurmadan kopyalar.
2. Yedek kopya üzerinde `PRAGMA integrity_check` çalıştırır; `ok` dönmezse işlemi hata koduyla durdurur.
3. Yedek veritabanını `gzip` ile sıkıştırır ve varsa `data/uploads/` klasörünü `.tar.gz` olarak arşivler.
4. Tüm yedek dosyaları için `SHA256SUMS` oluşturur.
5. **GFS (Grandfather-Father-Son) Saklama Politikası**:
   - Son 7 günlük yedek tutulur.
   - Pazar günleri haftalık klasöre kopyalanır, son 4 haftalık yedek tutulur.
   - Ayın 1'inde aylık klasöre kopyalanır, son 3 aylık yedek tutulur.
6. İsteğe bağlı olarak `REMOTE_RSYNC_TARGET` veya `RCLONE_REMOTE` tanımlanırsa yedeği uzak depolamaya aktarır.

### Zamanlama Seçenekleri

- **Docker Compose:** `deploy/docker-compose.yml` içindeki `backup` servisi her 24 saatte bir `scripts/backup.sh` çalıştırır.
- **Systemd Timer:** `deploy/gelengi-backup.service` ve `deploy/gelengi-backup.timer` dosyalarını `/etc/systemd/system/` altına kopyalayıp etkinleştirin:
  ```bash
  sudo systemctl enable --now gelengi-backup.timer
  ```
- **Cron:** `deploy/crontab.example` içindeki satırı `crontab -e` ile ekleyin (her gece 03:15).

## 4. Geri Yükleme Testi

Herhangi bir yedeği geri yüklemek için:

```bash
./scripts/restore.sh backups/daily/gelengi-YYYYMMDD-HHMMSS.sqlite.gz
```

Betik, mevcut veritabanının `gelengi.sqlite.pre-restore` kopyasını aldıktan sonra yedeği açar ve bütünlük kontrolü yapar.
