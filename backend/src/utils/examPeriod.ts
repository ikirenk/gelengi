export interface ParsedExamPeriod {
  exam_period: string;
  similar_to_period: string;
}

/**
 * Deste veya etiket adından (ör. "24-25", "25-26A", "25-26Aai", "23-24Ai")
 * doğrudan çıkmış yılını veya benzer olduğu yılı çıkarır.
 */
export function parseExamPeriod(rawLabel: string): ParsedExamPeriod {
  const label = (rawLabel || '').trim();
  if (!label) return { exam_period: '', similar_to_period: '' };

  const aiMatch = label.match(
    /(\d{2,4}\s*[-/]\s*\d{2,4})([A-Za-z])?(?:\s*(?:ai\b|yapay|benzer|similar))/i
  );
  if (aiMatch) {
    const base = normalizeRange(aiMatch[1]);
    const groupLetter = aiMatch[2] ? aiMatch[2].toUpperCase() : '';
    return {
      exam_period: '',
      similar_to_period: `${base}${groupLetter}`,
    };
  }

  const rangeMatch = label.match(/(\d{2,4}\s*[-/]\s*\d{2,4})(\s*[A-Za-z]\b)?/);
  if (rangeMatch) {
    const base = normalizeRange(rangeMatch[1]);
    const groupLetter = rangeMatch[2] ? rangeMatch[2].trim().toUpperCase() : '';
    const combined = `${base}${groupLetter}`;
    if (/(?:ai\b|yapay|benzer|similar)/i.test(label)) {
      return { exam_period: '', similar_to_period: combined };
    }
    return { exam_period: combined, similar_to_period: '' };
  }

  const singleYear = label.match(/\b(20\d{2})\b/);
  if (singleYear) {
    if (/(?:ai\b|yapay|benzer|similar)/i.test(label)) {
      return { exam_period: '', similar_to_period: singleYear[1] };
    }
    return { exam_period: singleYear[1], similar_to_period: '' };
  }

  return { exam_period: '', similar_to_period: '' };
}

function normalizeRange(raw: string): string {
  const parts = raw
    .replace(/\s+/g, '')
    .split(/[-/]/)
    .map((p) => (p.length === 4 ? p.slice(2) : p));
  return parts.join('-');
}
