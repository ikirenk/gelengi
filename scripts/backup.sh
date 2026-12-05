#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
DB_FILE="${DATA_DIR}/gelengi.sqlite"
UPLOADS_DIR="${DATA_DIR}/uploads"

DAILY_DIR="${BACKUP_DIR}/daily"
WEEKLY_DIR="${BACKUP_DIR}/weekly"
MONTHLY_DIR="${BACKUP_DIR}/monthly"

mkdir -p "${DAILY_DIR}" "${WEEKLY_DIR}" "${MONTHLY_DIR}"

if [ ! -f "${DB_FILE}" ]; then
  echo "Hata: Veritabanı bulunamadı: ${DB_FILE}" >&2
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
DAY_OF_WEEK="$(date +%u)"   # 7 = Pazar
DAY_OF_MONTH="$(date +%d)"  # 01 = Ayın ilk günü

RAW_DB="${DAILY_DIR}/gelengi-${STAMP}.sqlite"
GZ_DB="${RAW_DB}.gz"

# 1. WAL kilitlenmesi olmadan sıcak yedek
sqlite3 "${DB_FILE}" ".backup '${RAW_DB}'"

# 2. Bütünlük doğrulaması
INTEGRITY="$(sqlite3 "${RAW_DB}" "PRAGMA integrity_check;")"
if [ "${INTEGRITY}" != "ok" ]; then
  echo "Hata: Bütünlük kontrolü başarısız: ${INTEGRITY}" >&2
  rm -f "${RAW_DB}"
  exit 1
fi

gzip -9 "${RAW_DB}"

# 3. Ses ve yüklenen dosyaların arşivi (varsa)
UPLOADS_ARCHIVE=""
if [ -d "${UPLOADS_DIR}" ] && [ -n "$(ls -A "${UPLOADS_DIR}" 2>/dev/null || true)" ]; then
  UPLOADS_ARCHIVE="${DAILY_DIR}/uploads-${STAMP}.tar.gz"
  tar -czf "${UPLOADS_ARCHIVE}" -C "${DATA_DIR}" uploads
fi

# 4. SHA-256 doğrulama özeti
sha256sum "${GZ_DB}" > "${GZ_DB}.sha256"
if [ -n "${UPLOADS_ARCHIVE}" ]; then
  sha256sum "${UPLOADS_ARCHIVE}" > "${UPLOADS_ARCHIVE}.sha256"
fi

# 5. GFS (7 günlük / 4 haftalık / 3 aylık) kopyalama ve temizlik
if [ "${DAY_OF_WEEK}" = "7" ]; then
  cp "${GZ_DB}" "${GZ_DB}.sha256" "${WEEKLY_DIR}/"
  [ -n "${UPLOADS_ARCHIVE}" ] && cp "${UPLOADS_ARCHIVE}" "${UPLOADS_ARCHIVE}.sha256" "${WEEKLY_DIR}/"
fi

if [ "${DAY_OF_MONTH}" = "01" ]; then
  cp "${GZ_DB}" "${GZ_DB}.sha256" "${MONTHLY_DIR}/"
  [ -n "${UPLOADS_ARCHIVE}" ] && cp "${UPLOADS_ARCHIVE}" "${UPLOADS_ARCHIVE}.sha256" "${MONTHLY_DIR}/"
fi

find "${DAILY_DIR}" -type f -mtime +7 -delete
find "${WEEKLY_DIR}" -type f -mtime +28 -delete
find "${MONTHLY_DIR}" -type f -mtime +90 -delete

# 6. İsteğe bağlı uzak sunucu senkronizasyonu
if [ -n "${REMOTE_RSYNC_TARGET:-}" ] && command -v rsync >/dev/null 2>&1; then
  rsync -az --delete "${BACKUP_DIR}/" "${REMOTE_RSYNC_TARGET}"
fi

if [ -n "${RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
  rclone sync "${BACKUP_DIR}" "${RCLONE_REMOTE}"
fi

echo "Yedekleme tamamlandı: ${GZ_DB} (integrity_check=ok)"
