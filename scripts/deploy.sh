#!/usr/bin/env bash
# Gelengi sunucu tarafı Git sürüm güncelleme ve geri alma (rollback) betiği
# Kullanım:
#   ./scripts/deploy.sh                -> origin/main son sürümüne günceller
#   ./scripts/deploy.sh v1.2.0         -> belirtilen tag/commit'e geçirir
#   ./scripts/deploy.sh rollback <ref> -> belirtilen tag/commit'e geri döner

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/gelengi}"
SERVICE_NAME="${SERVICE_NAME:-gelengi}"

cd "${APP_DIR}"

if [ ! -d ".git" ]; then
  echo "Hata: ${APP_DIR} bir Git deposu değil." >&2
  echo "İpucu: Sunucuyu Git ile bağlamak için 'git init && git remote add origin <repo-url> && git fetch && git reset --hard origin/main' (data/ ve .env hariç) çalıştırabilirsiniz." >&2
  exit 1
fi

TARGET_REF="${1:-origin/main}"
if [ "$TARGET_REF" = "rollback" ]; then
  TARGET_REF="${2:-HEAD~1}"
fi

echo "==> 1/5 Otomatik yedek alınıyor..."
if [ -f "${APP_DIR}/data/gelengi.sqlite" ]; then
  DATA_DIR="${APP_DIR}/data" BACKUP_DIR="${APP_DIR}/backups" "${APP_DIR}/scripts/backup.sh"
fi

echo "==> 2/5 Sürüm çekiliyor: ${TARGET_REF}"
git fetch --all --tags
git checkout --force "${TARGET_REF}"
git rev-parse --short HEAD > "${APP_DIR}/.deploy-commit"
echo "Aktif commit: $(cat "${APP_DIR}/.deploy-commit")"

echo "==> 3/5 Frontend ve Backend derleniyor..."
npm --prefix "${APP_DIR}/frontend" ci
npm --prefix "${APP_DIR}/frontend" run build
npm --prefix "${APP_DIR}/backend" ci
npm --prefix "${APP_DIR}/backend" run build

echo "==> 4/5 Servis yeniden başlatılıyor (${SERVICE_NAME})..."
systemctl restart "${SERVICE_NAME}"
sleep 2

echo "==> 5/5 Sağlık ve sürüm kontrolü yapılıyor..."
curl -fsS http://127.0.0.1:3001/api/health
echo ""
