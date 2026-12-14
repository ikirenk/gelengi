#!/usr/bin/env bash
# Gelengi yerel TTS (sherpa-onnx Supertonic 3 / Piper) model ve çalışma zamanı kurulum betiği
# Kullanım:
#   ./scripts/setup-tts-model.sh             -> Varsayılan olarak Supertonic 3 INT8 kurar
#   ./scripts/setup-tts-model.sh supertonic  -> Supertonic 3 INT8 (~31 dil, Türkçe dahil)
#   ./scripts/setup-tts-model.sh piper       -> Piper Türkçe (tr_TR-dfki-medium, daha hafif)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENGINE="${1:-supertonic}"
DATA_DIR="${DATA_DIR:-${REPO_ROOT}/data}"
TTS_MODEL_DIR="${TTS_MODEL_DIR:-${DATA_DIR}/tts-models}"

mkdir -p "${TTS_MODEL_DIR}"

case "${ENGINE}" in
  supertonic)
    MODEL_ARCHIVE="sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2"
    MODEL_DIR_NAME="sherpa-onnx-supertonic-3-tts-int8-2026-05-11"
    MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${MODEL_ARCHIVE}"
    ;;
  piper)
    MODEL_ARCHIVE="vits-piper-tr_TR-dfki-medium.tar.bz2"
    MODEL_DIR_NAME="vits-piper-tr_TR-dfki-medium"
    MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${MODEL_ARCHIVE}"
    ;;
  *)
    echo "Kullanım: $0 [supertonic|piper]" >&2
    exit 1
    ;;
esac

echo "==> 1/3 sherpa-onnx-node paketi kontrol ediliyor..."
if node -e "require.resolve('sherpa-onnx-node', { paths: ['${REPO_ROOT}/backend', '${REPO_ROOT}'] })" 2>/dev/null; then
  echo "sherpa-onnx-node zaten kurulu."
else
  echo "sherpa-onnx-node kuruluyor (--no-save)..."
  npm --prefix "${REPO_ROOT}/backend" install --no-save sherpa-onnx-node
fi

echo "==> 2/3 Model dosyaları indiriliyor (${ENGINE})..."
TARGET_MODEL_PATH="${TTS_MODEL_DIR}/${MODEL_DIR_NAME}"
if [ -d "${TARGET_MODEL_PATH}" ] && [ -n "$(ls -A "${TARGET_MODEL_PATH}" 2>/dev/null)" ]; then
  echo "Model klasörü zaten mevcut: ${TARGET_MODEL_PATH}"
else
  TMP_ARCHIVE="${TTS_MODEL_DIR}/${MODEL_ARCHIVE}"
  curl -fL --progress-bar -o "${TMP_ARCHIVE}" "${MODEL_URL}"
  tar -xjf "${TMP_ARCHIVE}" -C "${TTS_MODEL_DIR}"
  rm -f "${TMP_ARCHIVE}"
  echo "Model açıldı: ${TARGET_MODEL_PATH}"
fi

echo "==> 3/3 Sistem ses kodlayıcı (ffmpeg) kontrolü..."
if command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg bulundu: $(ffmpeg -version | head -n 1)"
  echo "Üretilen sesler Opus (.ogg) olarak sıkıştırılacak."
else
  echo "Uyarı: ffmpeg bulunamadı. Sesler sıkıştırılmamış WAV olarak önbelleklenecek."
  echo "Opus sıkıştırma için 'sudo apt install ffmpeg' önerilir."
fi

echo ""
echo "Kurulum tamamlandı. Önerilen .env ayarları:"
echo "  TTS_ENGINE=${ENGINE}"
echo "  TTS_MODEL_DIR=${TTS_MODEL_DIR}"
echo "  TTS_AUDIO_FORMAT=opus"
