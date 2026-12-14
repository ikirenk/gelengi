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

  const cancelledIds = new Set();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  const processJob = (job) => {
    const { id, chunks, outWavPath, sid = 0, speed = 1.0 } = job;
    const rawChunks = Array.isArray(chunks) ? chunks : [];
    const total = rawChunks.length;
    const pieces = [];
    let sampleRate = tts.sampleRate || 22050;
    let index = 0;

    const finalizeJob = () => {
      try {
        const pauseSamples = Math.round(sampleRate * 0.22);
        const totalSamples =
          pieces.reduce((acc, p) => acc + p.samples.length, 0) +
          Math.max(0, pieces.length - 1) * pauseSamples;

        const combined = new Float32Array(Math.max(1, totalSamples));
        const blockRanges = new Map();
        let cursor = 0;

        for (let i = 0; i < pieces.length; i++) {
          const piece = pieces[i];
          const startSample = cursor;
          combined.set(piece.samples, cursor);
          cursor += piece.samples.length;
          const endSample = cursor;

          const prev = blockRanges.get(piece.blockIndex);
          if (!prev) {
            blockRanges.set(piece.blockIndex, { startSample, endSample });
          } else {
            prev.endSample = endSample;
          }

          if (i < pieces.length - 1) {
            cursor += pauseSamples;
          }
        }

        const blockTimings = Array.from(blockRanges.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([blockIdx, range]) => ({
            index: blockIdx,
            startSec: Number((range.startSample / sampleRate).toFixed(3)),
            endSec: Number((range.endSample / sampleRate).toFixed(3)),
          }));

        writePcm16MonoWav(outWavPath, combined, sampleRate);
        sendMsg({
          type: 'done',
          id,
          sampleRate,
          durationSec: Number((combined.length / sampleRate).toFixed(3)),
          blockTimings,
        });
      } catch (err) {
        sendMsg({
          type: 'error',
          id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    const step = () => {
      if (cancelledIds.has(id)) {
        cancelledIds.delete(id);
        sendMsg({ type: 'cancelled', id });
        return;
      }

      if (index >= total) {
        finalizeJob();
        return;
      }

      try {
        const entry = rawChunks[index];
        const chunkText =
          typeof entry === 'string'
            ? entry.trim()
            : String(entry?.text || '').trim();
        const blockIndex =
          typeof entry === 'object' && entry !== null && Number.isInteger(entry.blockIndex)
            ? entry.blockIndex
            : index;

        if (chunkText) {
          const audio = tts.generate({
            text: chunkText,
            sid,
            speed,
          });
          if (audio?.sampleRate) sampleRate = audio.sampleRate;
          if (audio?.samples && audio.samples.length > 0) {
            pieces.push({ blockIndex, samples: audio.samples });
          }
        }

        index += 1;
        sendMsg({ type: 'progress', id, done: index, total });
        setImmediate(step);
      } catch (err) {
        sendMsg({
          type: 'error',
          id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    setImmediate(step);
  };

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (msg.type === 'cancel' && msg.id) {
      cancelledIds.add(msg.id);
      return;
    }

    processJob(msg);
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
