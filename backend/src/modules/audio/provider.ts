import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../../config.js';

export interface TranscriptionResult {
  transcript: string;
  autoSummary: string;
}

export interface TranscriptionProvider {
  transcribe(filePath: string, topicTitle: string, mimeType: string): Promise<TranscriptionResult>;
}

class MockTranscriptionProvider implements TranscriptionProvider {
  async transcribe(filePath: string, topicTitle: string): Promise<TranscriptionResult> {
    const filename = path.basename(filePath);
    const transcript = [
      `[Otomatik Transkript — ${topicTitle}]`,
      `Kaynak dosya: ${filename}`,
      `Ders anlatımında ilk aşamada ${topicTitle} tablosunun klinik prezentasyonu, ayırt edici fizik muayene bulguları ve başlangıç tetkik sırası vurgulanıyor.`,
      `İkinci bölümde ayırıcı tanıdaki tuzaklar, ilk basamak tedavi adımları ve acil yönlendirme kriterleri özetleniyor.`,
    ].join('\n');

    const autoSummary = [
      `### ${topicTitle} — Ses Kaydı Taslak Özeti`,
      `- **İlk değerlendirme:** Öyküde başlangıç zamanı, eşlik eden alarm bulguları ve risk faktörleri sorgulanır.`,
      `- **Tetkik sırası:** Yatak başı hızlı değerlendirme sonrası hedefe yönelik laboratuvar ve görüntüleme istenir.`,
      `- **Tedavi vurgusu:** İlk saatte stabilizasyon sağlanır, kontrendikasyonlar kontrol edildikten sonra kesin tedaviye geçilir.`,
    ].join('\n');

    return { transcript, autoSummary };
  }
}

class OpenAITranscriptionProvider implements TranscriptionProvider {
  constructor(private apiKey: string) {}

  async transcribe(filePath: string, topicTitle: string, mimeType: string): Promise<TranscriptionResult> {
    if (!this.apiKey) {
      throw new Error('OPENAI_API_KEY tanımlı değil.');
    }
    const buf = fs.readFileSync(filePath);
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mimeType }), path.basename(filePath));
    form.append('model', 'whisper-1');
    form.append('language', 'tr');

    const trRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
    });
    if (!trRes.ok) {
      throw new Error(`OpenAI transkript hatası: ${trRes.status}`);
    }
    const trData = (await trRes.json()) as { text?: string };
    const transcript = trData.text || '';

    const sumRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'Tıp dersi ses kaydı transkriptini sade, madde işaretli, sınav odaklı Türkçe özet haline getir.',
          },
          {
            role: 'user',
            content: `Konu: ${topicTitle}\n\nTranskript:\n${transcript}`,
          },
        ],
      }),
    });
    const sumData = (await sumRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const autoSummary = sumData.choices?.[0]?.message?.content || transcript.slice(0, 500);
    return { transcript, autoSummary };
  }
}

class LocalWhisperProvider implements TranscriptionProvider {
  constructor(private endpointUrl: string) {}

  async transcribe(filePath: string, topicTitle: string, mimeType: string): Promise<TranscriptionResult> {
    if (!this.endpointUrl) {
      throw new Error('LOCAL_WHISPER_URL tanımlı değil.');
    }
    const buf = fs.readFileSync(filePath);
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mimeType }), path.basename(filePath));
    const res = await fetch(this.endpointUrl, { method: 'POST', body: form });
    if (!res.ok) {
      throw new Error(`Local Whisper hatası: ${res.status}`);
    }
    const data = (await res.json()) as { text?: string; summary?: string };
    const transcript = data.text || '';
    const autoSummary =
      data.summary ||
      `### ${topicTitle} — Transkript Özeti\n${transcript.slice(0, 600)}`;
    return { transcript, autoSummary };
  }
}

export function createTranscriptionProvider(config: AppConfig): TranscriptionProvider {
  if (config.transcriptionProvider === 'openai' && config.openAiApiKey) {
    return new OpenAITranscriptionProvider(config.openAiApiKey);
  }
  if (config.transcriptionProvider === 'local_whisper' && config.localWhisperUrl) {
    return new LocalWhisperProvider(config.localWhisperUrl);
  }
  return new MockTranscriptionProvider();
}
