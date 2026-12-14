#!/usr/bin/env node
/**
 * Gelengi TTS Alt Süreci (sherpa-onnx-node)
 *
 * Ana Express sunucu sürecini bloke etmemek ve boşta kaldığında ONNX RAM'ini
 * serbest bırakmak için ayrı süreç olarak çalışır.
 * stdin üzerinden satır bazlı JSON istekleri alır, stdout üzerinden progress/done yazar.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadSherpaOnnx() {
  const candidates = [
    path.join(ROOT_DIR, 'backend', 'package.json'),
    path.join(ROOT_DIR, 'package.json'),
    path.join(process.cwd(), 'package.json'),
  ];
  for (const pkgPath of candidates) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      return req('sherpa-onnx-node');
    } catch {
      // Bir sonraki aday yola geç
    }
  }
  const req = createRequire(import.meta.url);
  return req('sherpa-onnx-node');
}

function collectCandidateDirs(baseDir) {
  const dirs = [];
  if (!baseDir || !fs.existsSync(baseDir)) return dirs;
  dirs.push(baseDir);
  try {
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const sub = path.join(baseDir, entry.name);
        dirs.push(sub);
        try {
          for (const nested of fs.readdirSync(sub, { withFileTypes: true })) {
            if (nested.isDirectory()) {
              dirs.push(path.join(sub, nested.name));
            }
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return dirs;
}

function pickOnnxFile(dir, baseName) {
  const int8 = path.join(dir, `${baseName}.int8.onnx`);
  if (fs.existsSync(int8)) return int8;
  const fp32 = path.join(dir, `${baseName}.onnx`);
  if (fs.existsSync(fp32)) return fp32;
  return null;
}

function findSupertonicDir(dirs) {
  for (const dir of dirs) {
    const durationPredictor = pickOnnxFile(dir, 'duration_predictor');
    const textEncoder = pickOnnxFile(dir, 'text_encoder');
    const vectorEstimator = pickOnnxFile(dir, 'vector_estimator');
    const vocoder = pickOnnxFile(dir, 'vocoder');
    const ttsJson = path.join(dir, 'tts.json');
    const unicodeIndexer = path.join(dir, 'unicode_indexer.bin');
    const voiceStyle = path.join(dir, 'voice.bin');

    if (
      durationPredictor &&
      textEncoder &&
      vectorEstimator &&
      vocoder &&
      fs.existsSync(ttsJson) &&
      fs.existsSync(unicodeIndexer) &&
      fs.existsSync(voiceStyle)
    ) {
      return {
        engine: 'supertonic',
        modelName: path.basename(dir),
        config: {
          supertonic: {
            durationPredictor,
            textEncoder,
            vectorEstimator,
            vocoder,
            ttsJson,
            unicodeIndexer,
            voiceStyle,
          },
        },
      };
    }
  }
  return null;
}

function findPiperDir(dirs) {
  for (const dir of dirs) {
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    const tokens = path.join(dir, 'tokens.txt');
    if (!fs.existsSync(tokens)) continue;
    const onnxFiles = files.filter(
      (f) =>
        f.endsWith('.onnx') &&
        !f.startsWith('duration_predictor') &&
        !f.startsWith('text_encoder') &&
        !f.startsWith('vector_estimator') &&
        !f.startsWith('vocoder')
    );
    if (onnxFiles.length === 0) continue;
    const modelFile = path.join(dir, onnxFiles[0]);
    const espeakDir = path.join(dir, 'espeak-ng-data');
    return {
      engine: 'piper',
      modelName: path.basename(dir),
      config: {
        vits: {
          model: modelFile,
          tokens,
          ...(fs.existsSync(espeakDir) ? { dataDir: espeakDir } : {}),
        },
      },
    };
  }
  return null;
}

function resolveModelConfig(modelDir, preferredEngine, numThreads) {
  const dirs = collectCandidateDirs(modelDir);
  let detected = null;
  if (preferredEngine === 'supertonic') {
    detected = findSupertonicDir(dirs);
  } else if (preferredEngine === 'piper') {
    detected = findPiperDir(dirs);
  } else {
    detected = findSupertonicDir(dirs) || findPiperDir(dirs);
  }

  if (!detected) {
    throw new Error(`TTS model dosyaları bulunamadı (${modelDir}).`);
  }

  return {
    engine: detected.engine,
    modelName: detected.modelName,
    ttsConfig: {
      model: {
        ...detected.config,
        numThreads,
        debug: false,
        provider: 'cpu',
      },
      maxNumSentences: 1,
    },
  };
}

function writePcm16MonoWav(filePath, floatSamples, sampleRate) {
  const numSamples = floatSamples.length;
  const dataByteLength = numSamples * 2;
  const buffer = Buffer.allocUnsafe(44 + dataByteLength);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataByteLength, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataByteLength, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    const int16 = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    buffer.writeInt16LE(int16, offset);
    offset += 2;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
}

function sendMsg(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function main() {
  const modelDir = process.env.TTS_MODEL_DIR || path.join(ROOT_DIR, 'data', 'tts-models');
  const preferredEngine = process.env.TTS_ENGINE || 'auto';
  const numThreads = Math.max(1, Number(process.env.TTS_NUM_THREADS || 2));

  const sherpaOnnx = loadSherpaOnnx();
  const resolved = resolveModelConfig(modelDir, preferredEngine, numThreads);
  const tts =
    typeof sherpaOnnx.createOfflineTts === 'function'
      ? sherpaOnnx.createOfflineTts(resolved.ttsConfig)
      : new sherpaOnnx.OfflineTts(resolved.ttsConfig);

  sendMsg({
    type: 'ready',
    engine: resolved.engine,
    modelName: resolved.modelName,
    sampleRate: tts.sampleRate || 22050,
  });

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let job;
    try {
      job = JSON.parse(trimmed);
    } catch {
      return;
    }

    const { id, chunks, outWavPath, sid = 0, speed = 1.0 } = job;
    try {
      const pieceArrays = [];
      let sampleRate = tts.sampleRate || 22050;
      const total = Array.isArray(chunks) ? chunks.length : 0;

      for (let i = 0; i < total; i++) {
        const chunkText = String(chunks[i] || '').trim();
        if (chunkText) {
          const audio = tts.generate({
            text: chunkText,
            sid,
            speed,
          });
          if (audio?.sampleRate) sampleRate = audio.sampleRate;
          if (audio?.samples && audio.samples.length > 0) {
            pieceArrays.push(audio.samples);
          }
        }
        sendMsg({ type: 'progress', id, done: i + 1, total });
      }

      const pauseSamples = Math.round(sampleRate * 0.22);
      const totalSamples =
        pieceArrays.reduce((acc, arr) => acc + arr.length, 0) +
        Math.max(0, pieceArrays.length - 1) * pauseSamples;

      const combined = new Float32Array(Math.max(1, totalSamples));
      let cursor = 0;
      for (let i = 0; i < pieceArrays.length; i++) {
        combined.set(pieceArrays[i], cursor);
        cursor += pieceArrays[i].length;
        if (i < pieceArrays.length - 1) {
          cursor += pauseSamples;
        }
      }

      writePcm16MonoWav(outWavPath, combined, sampleRate);
      sendMsg({
        type: 'done',
        id,
        sampleRate,
        durationSec: Number((combined.length / sampleRate).toFixed(2)),
      });
    } catch (err) {
      sendMsg({
        type: 'error',
        id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

try {
  main();
} catch (err) {
  sendMsg({
    type: 'fatal',
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
}
