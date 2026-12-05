#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Kullanım: $0 <yedek.sqlite.gz> [uploads.tar.gz]" >&2
  exit 1
fi

BACKUP_GZ="$1"
UPLOADS_TAR="${2:-}"
DATA_DIR="${DATA_DIR:-./data}"
DB_FILE="${DATA_DIR}/gelengi.sqlite"

if [ ! -f "${BACKUP_GZ}" ]; then
  echo "Hata: Yedek dosyası bulunamadı: ${BACKUP_GZ}" >&2
  exit 1
fi

if [ -f "${BACKUP_GZ}.sha256" ]; then
  sha256sum -c "${BACKUP_GZ}.sha256"
fi

mkdir -p "${DATA_DIR}"

if [ -f "${DB_FILE}" ]; then
  cp "${DB_FILE}" "${DB_FILE}.pre-restore.$(date +%Y%m%d-%H%M%S)"
fi

TMP_DB="${DB_FILE}.restoring"
gzip -dc "${BACKUP_GZ}" > "${TMP_DB}"

INTEGRITY="$(sqlite3 "${TMP_DB}" "PRAGMA integrity_check;")"
if [ "${INTEGRITY}" != "ok" ]; then
  echo "Hata: Geri yüklenecek dosya bozuk: ${INTEGRITY}" >&2
  rm -f "${TMP_DB}"
  exit 1
fi

rm -f "${DB_FILE}-wal" "${DB_FILE}-shm"
mv "${TMP_DB}" "${DB_FILE}"

if [ -n "${UPLOADS_TAR}" ] && [ -f "${UPLOADS_TAR}" ]; then
  tar -xzf "${UPLOADS_TAR}" -C "${DATA_DIR}"
fi

echo "Geri yükleme tamamlandı: ${DB_FILE} (integrity_check=ok)"
