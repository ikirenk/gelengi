import React, { createContext, useContext, useEffect, useState } from 'react';

interface ClozeContextValue {
  active: boolean;
  revealSignal: number;
  hideSignal: number;
}

const ClozeContext = createContext<ClozeContextValue>({
  active: false,
  revealSignal: 0,
  hideSignal: 0,
});

export function useClozeContext(): ClozeContextValue {
  return useContext(ClozeContext);
}

export const ClozeProvider: React.FC<{
  active: boolean;
  revealSignal?: number;
  hideSignal?: number;
  children: React.ReactNode;
}> = ({ active, revealSignal = 0, hideSignal = 0, children }) => (
  <ClozeContext.Provider value={{ active, revealSignal, hideSignal }}>
    {children}
  </ClozeContext.Provider>
);

const ClozeChip: React.FC<{
  children: React.ReactNode;
  variant: 'bold' | 'boldItalic' | 'cloze' | 'highlight';
}> = ({ children, variant }) => {
  const { active, revealSignal, hideSignal } = useClozeContext();
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [active, hideSignal]);

  useEffect(() => {
    if (revealSignal > 0) setRevealed(true);
  }, [revealSignal]);

  if (!active) {
    if (variant === 'bold') {
      return <strong className="font-semibold text-stone-900 dark:text-white">{children}</strong>;
    }
    if (variant === 'boldItalic') {
      return (
        <strong className="font-semibold italic text-stone-900 dark:text-white">{children}</strong>
      );
    }
    return (
      <mark className="rounded bg-amber-100/80 px-1 font-medium text-stone-900 dark:bg-amber-900/50 dark:text-amber-100">
        {children}
      </mark>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((r) => !r);
      }}
      title={revealed ? 'Gizlemek için dokun' : 'Cevabı görmek için dokun'}
      className={`mx-0.5 inline rounded px-1.5 py-0.5 text-left font-semibold transition ${
        variant === 'boldItalic' ? 'italic' : ''
      } ${
        revealed
          ? 'bg-emerald-100 text-clinic-teal dark:bg-emerald-950/70 dark:text-emerald-300'
          : 'select-none bg-amber-200/85 text-transparent blur-[5px] hover:bg-amber-300/80 dark:bg-amber-900/70 [&_*]:text-transparent'
      }`}
    >
      {children}
    </button>
  );
};

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\leftrightarrow/g, '↔'],
  [/\\Leftrightarrow/g, '⇔'],
  [/\\rightarrow|\\to(?![a-zA-Z])/g, '→'],
  [/\\leftarrow/g, '←'],
  [/\\uparrow/g, '↑'],
  [/\\downarrow/g, '↓'],
  [/\\geq|\\ge(?![a-zA-Z])/g, '≥'],
  [/\\leq|\\le(?![a-zA-Z])/g, '≤'],
  [/\\neq|\\ne(?![a-zA-Z])/g, '≠'],
  [/\\approx/g, '≈'],
  [/\\equiv/g, '≡'],
  [/\\pm/g, '±'],
  [/\\mp/g, '∓'],
  [/\\times/g, '×'],
  [/\\cdot/g, '·'],
  [/\\div/g, '÷'],
  [/\\infty/g, '∞'],
  [/\\degree|\\circ/g, '°'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\gamma/g, 'γ'],
  [/\\delta/g, 'δ'],
  [/\\Delta/g, 'Δ'],
  [/\\epsilon|\\varepsilon/g, 'ε'],
  [/\\mu/g, 'μ'],
  [/\\kappa/g, 'κ'],
  [/\\lambda/g, 'λ'],
  [/\\sigma/g, 'σ'],
  [/\\Sigma/g, 'Σ'],
  [/\\omega/g, 'ω'],
  [/\\Omega/g, 'Ω'],
  [/\\pi/g, 'π'],
  [/\\theta/g, 'θ'],
  [/\\%/g, '%'],
  [/\\,/g, ' '],
];

function renderLatexInline(rawMath: string, keyPrefix: string): React.ReactNode {
  let expr = rawMath.trim();
  expr = expr.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^{}]*)\}/g, '$1');
  expr = expr.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1/$2)');
  for (const [pat, rep] of LATEX_SYMBOLS) {
    expr = expr.replace(pat, rep);
  }
  // Kalan süssüz \komut öneklerini temizle
  expr = expr.replace(/\\([a-zA-Z]+)/g, '$1');

  const subSupParts = expr.split(/(\^\{[^{}]+\}|_\{[^{}]+\}|\^[a-zA-Z0-9+-]|_[a-zA-Z0-9+-])/g);
  return (
    <span key={keyPrefix} className="font-medium">
      {subSupParts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('^{') && part.endsWith('}')) {
          return <sup key={idx}>{part.slice(2, -1)}</sup>;
        }
        if (part.startsWith('_{') && part.endsWith('}')) {
          return <sub key={idx}>{part.slice(2, -1)}</sub>;
        }
        if (part.startsWith('^') && part.length === 2) {
          return <sup key={idx}>{part.slice(1)}</sup>;
        }
        if (part.startsWith('_') && part.length === 2) {
          return <sub key={idx}>{part.slice(1)}</sub>;
        }
        return part;
      })}
    </span>
  );
}

function cleanStrayBoldMarkers(text: string): string {
  // Eşleşmemiş sondaki `**` belirtecini kaldır (ör. `### Başlık **`)
  const boldCount = (text.match(/\*\*/g) || []).length;
  if (boldCount % 2 === 1) {
    return text.replace(/\s*\*\*$/, '');
  }
  return text;
}

const TOKEN_RE =
  /(\$\$[^$\n]+\$\$|\$[^$\n]+\$|`[^`\n]+`|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|\{\{[^}]+\}\}|==[^=]+==|\*(?!\s)[^*\n]+?(?<!\s)\*)/g;

function renderInnerFormatting(text: string): React.ReactNode {
  const parts = text.split(/(\$\$[^$\n]+\$\$|\$[^$\n]+\$|`[^`\n]+`|\*(?!\s)[^*\n]+?(?<!\s)\*)/g);
  return parts.map((p, i) => {
    if (!p) return null;
    if (p.startsWith('$$') && p.endsWith('$$') && p.length > 4) {
      return renderLatexInline(p.slice(2, -2), `mi-${i}`);
    }
    if (p.startsWith('$') && p.endsWith('$') && p.length > 2) {
      return renderLatexInline(p.slice(1, -1), `mi-${i}`);
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          key={`ic-${i}`}
          className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[12px] dark:bg-stone-800"
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
      return (
        <em key={`em-${i}`} className="italic">
          {p.slice(1, -1)}
        </em>
      );
    }
    return p;
  });
}

function renderInlineTokens(rawText: string): React.ReactNode {
  const text = cleanStrayBoldMarkers(rawText);
  const parts = text.split(TOKEN_RE);
  return parts.map((p, i) => {
    if (!p) return null;
    if (p.startsWith('$$') && p.endsWith('$$') && p.length > 4) {
      return renderLatexInline(p.slice(2, -2), `m-${i}`);
    }
    if (p.startsWith('$') && p.endsWith('$') && p.length > 2) {
      return renderLatexInline(p.slice(1, -1), `m-${i}`);
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          key={`c-${i}`}
          className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[12px] text-stone-800 dark:bg-stone-800 dark:text-stone-200"
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith('***') && p.endsWith('***') && p.length > 6) {
      return (
        <ClozeChip key={`bi-${i}`} variant="boldItalic">
          {renderInnerFormatting(p.slice(3, -3))}
        </ClozeChip>
      );
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return (
        <ClozeChip key={`b-${i}`} variant="bold">
          {renderInnerFormatting(p.slice(2, -2))}
        </ClozeChip>
      );
    }
    if (p.startsWith('{{') && p.endsWith('}}') && p.length > 4) {
      return (
        <ClozeChip key={`cl-${i}`} variant="cloze">
          {renderInnerFormatting(p.slice(2, -2))}
        </ClozeChip>
      );
    }
    if (p.startsWith('==') && p.endsWith('==') && p.length > 4) {
      return (
        <ClozeChip key={`hl-${i}`} variant="highlight">
          {renderInnerFormatting(p.slice(2, -2))}
        </ClozeChip>
      );
    }
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
      return (
        <em key={`it-${i}`} className="italic">
          {renderInnerFormatting(p.slice(1, -1))}
        </em>
      );
    }
    return p;
  });
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === '\\' && stripped[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (stripped[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += stripped[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isTablePipeRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.length >= 2;
}

interface Props {
  content: string;
}

export const MarkdownBlock: React.FC<Props> = ({ content }) => {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      elements.push(<div key={`sp-${i}`} className="h-1" />);
      i += 1;
      continue;
    }

    // Markdown Tablo bloğu (başlık satırı + ayırıcı satır + veri satırları)
    if (
      isTablePipeRow(trimmed) &&
      i + 1 < lines.length &&
      isTableSeparatorRow(lines[i + 1].trimEnd())
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && isTablePipeRow(lines[i].trimEnd())) {
        bodyRows.push(splitTableRow(lines[i].trimEnd()));
        i += 1;
      }
      elements.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-xl border border-stone-200 dark:border-stone-700"
        >
          <table className="w-full border-collapse text-left text-xs leading-relaxed">
            <thead className="bg-stone-100/90 text-stone-900 dark:bg-stone-800/90 dark:text-stone-100">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="border-b border-r border-stone-200 px-3 py-2 font-bold last:border-r-0 dark:border-stone-700"
                  >
                    {renderInlineTokens(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 bg-white dark:divide-stone-700 dark:bg-stone-900/40">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="align-top odd:bg-stone-50/40 dark:odd:bg-stone-900/70">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="border-r border-stone-200 px-3 py-2 last:border-r-0 dark:border-stone-700"
                    >
                      {renderInlineTokens(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Yatay ayırıcı (--- / *** / ___)
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(
        <hr key={`hr-${i}`} className="my-2 border-stone-200 dark:border-stone-700" />
      );
      i += 1;
      continue;
    }

    // Başlıklar (# .. ####)
    if (trimmed.startsWith('#### ')) {
      elements.push(
        <h5
          key={`h4-${i}`}
          className="pt-1.5 text-sm font-bold text-stone-900 dark:text-stone-100"
        >
          {renderInlineTokens(trimmed.slice(5))}
        </h5>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      elements.push(
        <h4
          key={`h3-${i}`}
          className="pt-2 text-base font-semibold text-clinic-teal dark:text-emerald-400"
        >
          {renderInlineTokens(trimmed.slice(4))}
        </h4>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      elements.push(
        <h3
          key={`h2-${i}`}
          className="pt-2 text-lg font-bold text-stone-900 dark:text-stone-100"
        >
          {renderInlineTokens(trimmed.slice(3))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      elements.push(
        <h2
          key={`h1-${i}`}
          className="pt-2 text-lg font-extrabold text-clinic-teal dark:text-emerald-300"
        >
          {renderInlineTokens(trimmed.slice(2))}
        </h2>
      );
      i += 1;
      continue;
    }

    // Alıntı (>)
    if (trimmed.startsWith('> ')) {
      elements.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-4 border-clinic-teal/70 bg-emerald-50/40 px-3 py-1.5 text-sm text-stone-700 dark:bg-emerald-950/20 dark:text-stone-300"
        >
          {renderInlineTokens(trimmed.slice(2))}
        </blockquote>
      );
      i += 1;
      continue;
    }

    // Madde işaretli liste (girinti destekli)
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const indentSpaces = bulletMatch[1].replace(/\t/g, '  ').length;
      const level = Math.min(3, Math.floor(indentSpaces / 2));
      const padClasses = ['pl-2', 'pl-6', 'pl-10', 'pl-14'];
      elements.push(
        <div key={`ul-${i}`} className={`flex gap-2 ${padClasses[level]}`}>
          <span
            className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${
              level === 0 ? 'bg-clinic-amber' : 'border border-clinic-amber bg-transparent'
            }`}
          />
          <span className="min-w-0 flex-1">{renderInlineTokens(bulletMatch[2])}</span>
        </div>
      );
      i += 1;
      continue;
    }

    // Numaralı liste (girinti destekli)
    const numMatch = line.match(/^(\s*)(\d+\.)\s+(.*)$/);
    if (numMatch) {
      const indentSpaces = numMatch[1].replace(/\t/g, '  ').length;
      const level = Math.min(3, Math.floor(indentSpaces / 2));
      const padClasses = ['pl-2', 'pl-6', 'pl-10', 'pl-14'];
      elements.push(
        <div key={`ol-${i}`} className={`flex gap-2 ${padClasses[level]}`}>
          <span className="shrink-0 font-semibold text-clinic-teal">{numMatch[2]}</span>
          <span className="min-w-0 flex-1">{renderInlineTokens(numMatch[3])}</span>
        </div>
      );
      i += 1;
      continue;
    }

    elements.push(<p key={`p-${i}`}>{renderInlineTokens(trimmed)}</p>);
    i += 1;
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed text-stone-800 dark:text-stone-200">
      {elements}
    </div>
  );
};
