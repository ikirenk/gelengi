import {
  GENERAL_TURKISH_ABBR_TR,
  MEDICAL_ABBREVIATIONS_CASE_SENSITIVE_TR,
  MEDICAL_IONS_AND_FORMULAS_TR,
  MEDICAL_MICROBES_TR,
  MEDICAL_UNITS_TR,
} from './medicalAbbreviations.tr.js';

export const NORMALIZER_VERSION = 'tr-med-v3';

const TR_LETTER_OR_DIGIT = 'A-Za-zÇĞİÖŞÜçğıöşü0-9';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ROMAN_MAP: Record<string, string> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
  X: '10',
  XI: '11',
  XII: '12',
};

// Uzun kısaltmaların kısa kısaltmalardan önce eşleşmesi için uzunluğa göre sıralı
const SORTED_CASE_SENSITIVE_ABBR_ENTRIES = Object.entries(
  MEDICAL_ABBREVIATIONS_CASE_SENSITIVE_TR
).sort((a, b) => b[0].length - a[0].length);

const CASE_SENSITIVE_ABBR_PATTERNS: ReadonlyArray<[RegExp, string]> =
  SORTED_CASE_SENSITIVE_ABBR_ENTRIES.map(([abbr, expansion]) => [
    new RegExp(`(?<![${TR_LETTER_OR_DIGIT}])${escapeRegex(abbr)}(?![${TR_LETTER_OR_DIGIT}])`, 'g'),
    expansion,
  ]);

const UNIT_PATTERNS: ReadonlyArray<[RegExp, string]> = MEDICAL_UNITS_TR.map(([unit, expansion]) => [
  new RegExp(`(?<![${TR_LETTER_OR_DIGIT}])${escapeRegex(unit)}(?![${TR_LETTER_OR_DIGIT}])`, 'g'),
  expansion,
]);

const MICROBE_PATTERNS: ReadonlyArray<[RegExp, string]> = MEDICAL_MICROBES_TR.map(
  ([microbe, expansion]) => [
    new RegExp(
      `(?<![${TR_LETTER_OR_DIGIT}])${escapeRegex(microbe)}(?![${TR_LETTER_OR_DIGIT}])`,
      'g'
    ),
    expansion,
  ]
);

function formatDecimalForSpeech(raw: string): string {
  return raw.replace(/(\d)[.,](\d)/g, '$1 virgül $2');
}

function stripMarkdownStructure(markdown: string): string {
  let text = markdown.replace(/\r\n/g, '\n');

  // Görselleri kaldır, linklerin metnini koru
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  // Kod blokları ve inline code işaretlerini temizle
  text = text.replace(/```[\s\S]*?```/g, (block) =>
    block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')
  );
  text = text.replace(/`([^`]+)`/g, '$1');

  // HTML etiketlerini kaldır
  text = text.replace(/<[^>]+>/g, ' ');

  // Markdown yatay ayraçları ve tablo ayırıcı satırları kaldır
  text = text.replace(/^\s*[-*_]{3,}\s*$/gm, '');
  text = text.replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, '');

  // Satır bazlı başlık ve liste duraklamaları
  const lines = text.split('\n').map((rawLine) => {
    let line = rawLine.trim();
    if (!line) return '';

    // Alıntı işareti
    line = line.replace(/^>\s*/, '');

    // Başlık (#) -> cümle sonu nokta ekle
    const headingMatch = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const title = headingMatch[1].trim();
      return /[.!?:]$/.test(title) ? title : `${title}.`;
    }

    // Tablo satırı
    if (line.includes('|')) {
      const cells = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      if (cells.length > 0) {
        const joined = cells.join(', ');
        return /[.!?:]$/.test(joined) ? joined : `${joined}.`;
      }
      return '';
    }

    // Madde işaretleri ve numaralı listeler
    const bulletMatch = line.match(/^(?:[-*+•]|\d+[.)])\s+(.+)$/);
    if (bulletMatch) {
      const item = bulletMatch[1].trim();
      return /[.!?:;]$/.test(item) ? item : `${item}.`;
    }

    return line;
  });

  text = lines.filter(Boolean).join('\n');

  // Kalın / italik / üstü çizili vurguları temizle
  text = text.replace(/(\*\*|__|\*|~~)/g, '');

  return text;
}

export function normalizeMedicalMarkdownForTts(markdown: string): string {
  if (!markdown || !markdown.trim()) return '';

  let text = stripMarkdownStructure(markdown);

  // 1. Klinik birimler, mikroorganizmalar ve iyon/kimyasal formüller (sayısal/sembol dönüşümlerinden önce)
  for (const [pattern, expansion] of UNIT_PATTERNS) {
    text = text.replace(pattern, expansion);
  }
  for (const [pattern, expansion] of MICROBE_PATTERNS) {
    text = text.replace(pattern, expansion);
  }
  for (const [pattern, expansion] of MEDICAL_IONS_AND_FORMULAS_TR) {
    text = text.replace(pattern, expansion);
  }

  // Bağlamsal litre birimi (yalnızca önünde sayı/aralık olan 'L'; cümle içi L-dopa, L4-L5, Tip L bozulmaz)
  text = text.replace(
    /(?<![A-Za-zÇĞİÖŞÜçğıöşü])(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?)\s*L(?![A-Za-zÇĞİÖŞÜçğıöşü0-9/])/g,
    '$1 litre'
  );

  // 2. Klinik semboller ve operatörler
  text = text
    .replace(/↑↑/g, ' belirgin artmış ')
    .replace(/↑/g, ' artmış ')
    .replace(/↓↓/g, ' belirgin azalmış ')
    .replace(/↓/g, ' azalmış ')
    .replace(/<->|↔/g, ' ile ilişkili ')
    .replace(/->|→|⇒/g, ', sonuç olarak ')
    .replace(/≥|>=/g, ' büyük veya eşit ')
    .replace(/≤|<=/g, ' küçük veya eşit ')
    .replace(/>/g, ' büyüktür ')
    .replace(/</g, ' küçüktür ')
    .replace(/±/g, ' artı eksi ')
    .replace(/\(\+\)/g, ' pozitif ')
    .replace(/\(-\)/g, ' negatif ');

  // 3. Bağlamsal Roma rakamları
  text = text.replace(
    /\b(Tip|Evre|Sınıf|Grade|Faktör|Kraniyal sinir|Kranial sinir)\s+(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)\b/gi,
    (_m, label: string, roman: string) => {
      const mapped = ROMAN_MAP[roman.toUpperCase()];
      return mapped ? `${label} ${mapped}` : `${label} ${roman}`;
    }
  );

  // 4. Yüzde ifadeleri (%95 veya 95%)
  text = text.replace(/%(\d+(?:[.,]\d+)?)/g, (_m, num: string) => `yüzde ${formatDecimalForSpeech(num)}`);
  text = text.replace(/(\d+(?:[.,]\d+)?)%/g, (_m, num: string) => `yüzde ${formatDecimalForSpeech(num)}`);

  // 5. Sayı aralıkları (ör. 7.35-7.45 veya 10-20)
  text = text.replace(
    /(?<![A-Za-zÇĞİÖŞÜçğıöşü0-9])(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)(?![A-Za-zÇĞİÖŞÜçğıöşü0-9])/g,
    (_m, left: string, right: string) =>
      `${formatDecimalForSpeech(left)} ile ${formatDecimalForSpeech(right)} arası`
  );

  // 6. Sayı/sayı oranları (ör. 120/80)
  text = text.replace(
    /(?<![A-Za-zÇĞİÖŞÜçğıöşü0-9])(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)(?![A-Za-zÇĞİÖŞÜçğıöşü0-9])/g,
    (_m, left: string, right: string) =>
      `${formatDecimalForSpeech(left)} bölü ${formatDecimalForSpeech(right)}`
  );

  // 7. Kalan ondalık sayılar (ör. 3.5 -> 3 virgül 5)
  text = text.replace(/(\d)[.,](\d)/g, '$1 virgül $2');

  // 8. Büyük/küçük harf duyarlı tıbbi kısaltmalar
  for (const [pattern, expansion] of CASE_SENSITIVE_ABBR_PATTERNS) {
    text = text.replace(pattern, expansion);
  }

  // 9. Genel Türkçe kısaltmalar
  for (const [pattern, expansion] of GENERAL_TURKISH_ABBR_TR) {
    text = text.replace(pattern, expansion);
  }

  // 10. Boşluk ve noktalama temizliği
  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/\n{2,}/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

  return text.trim();
}

function splitOversizedSegment(segment: string, maxChars: number): string[] {
  if (segment.length <= maxChars) return [segment];
  const out: string[] = [];
  let remaining = segment.trim();

  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    let cut = Math.max(slice.lastIndexOf('; '), slice.lastIndexOf(', '));
    if (cut < Math.floor(maxChars * 0.4)) {
      cut = slice.lastIndexOf(' ');
    }
    if (cut <= 0) {
      cut = maxChars;
    }
    const piece = remaining.slice(0, cut).trim();
    if (piece) out.push(piece);
    remaining = remaining.slice(cut).replace(/^[,;\s]+/, '').trim();
  }

  if (remaining) out.push(remaining);
  return out;
}

export function splitIntoTtsChunks(text: string, maxChars = 320): string[] {
  if (!text || !text.trim()) return [];
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    const sentences = para
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let buffer = '';
    for (const sentence of sentences) {
      const pieces = splitOversizedSegment(sentence, maxChars);
      for (const piece of pieces) {
        if (!buffer) {
          buffer = piece;
        } else if (buffer.length + 1 + piece.length <= maxChars) {
          buffer = `${buffer} ${piece}`;
        } else {
          chunks.push(buffer);
          buffer = piece;
        }
      }
    }
    if (buffer) {
      chunks.push(buffer);
    }
  }

  return chunks;
}

export interface TtsMarkdownBlock {
  index: number;
  markdown: string;
  normalized: string;
  chunks: string[];
}

export function splitMarkdownIntoBlocks(
  markdown: string,
  maxChunkChars = 320
): TtsMarkdownBlock[] {
  if (!markdown || !markdown.trim()) return [];

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const rawBlocks: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Kod bloğu (``` ... ```)
    if (trimmed.startsWith('```')) {
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        buf.push(lines[i]);
        if (lines[i].trim().startsWith('```')) {
          i += 1;
          break;
        }
        i += 1;
      }
      rawBlocks.push(buf.join('\n'));
      continue;
    }

    // 2. Markdown tablo bloğu (ardışık '|' içeren satırlar)
    if (trimmed.startsWith('|') || (trimmed.includes('|') && /^\s*\|?(\s*:?-{2,}:?\s*\|)+/.test(lines[i + 1] || ''))) {
      const buf = [line];
      i += 1;
      while (i < lines.length && lines[i].trim().includes('|')) {
        buf.push(lines[i]);
        i += 1;
      }
      rawBlocks.push(buf.join('\n'));
      continue;
    }

    // 3. Başlık (# ...)
    if (/^#{1,6}\s+/.test(trimmed)) {
      rawBlocks.push(line);
      i += 1;
      continue;
    }

    // 4. Yatay ayraç
    if (/^\s*[-*_]{3,}\s*$/.test(trimmed)) {
      i += 1;
      continue;
    }

    // 5. Üst düzey liste maddesi (girintisiz veya 0-1 boşluklu); girintili alt maddeler buna bağlanır
    if (/^\s{0,1}(?:[-*+•]|\d+[.)])\s+/.test(line)) {
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i];
        const nextTrimmed = nextLine.trim();
        if (!nextTrimmed) break;
        if (/^(?:\s{2,}|\t)/.test(nextLine)) {
          buf.push(nextLine);
          i += 1;
          continue;
        }
        break;
      }
      rawBlocks.push(buf.join('\n'));
      continue;
    }

    // 6. Normal paragraf / alıntı bloğu
    const buf = [line];
    i += 1;
    while (i < lines.length) {
      const nextLine = lines[i];
      const nextTrimmed = nextLine.trim();
      if (
        !nextTrimmed ||
        nextTrimmed.startsWith('```') ||
        /^#{1,6}\s+/.test(nextTrimmed) ||
        /^\s*[-*_]{3,}\s*$/.test(nextTrimmed) ||
        /^\s{0,1}(?:[-*+•]|\d+[.)])\s+/.test(nextLine) ||
        nextTrimmed.startsWith('|')
      ) {
        break;
      }
      buf.push(nextLine);
      i += 1;
    }
    rawBlocks.push(buf.join('\n'));
  }

  const blocks: TtsMarkdownBlock[] = [];
  for (const rawMd of rawBlocks) {
    const normalized = normalizeMedicalMarkdownForTts(rawMd);
    const chunks = splitIntoTtsChunks(normalized, maxChunkChars);
    if (!normalized || chunks.length === 0) continue;
    blocks.push({
      index: blocks.length,
      markdown: rawMd,
      normalized,
      chunks,
    });
  }

  return blocks;
}
