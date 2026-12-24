import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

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

interface TooltipState {
  term: string;
  definition: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
  pinned: boolean;
}

interface AbbreviationContextValue {
  enabled: boolean;
  map: Record<string, string>;
  regex: RegExp | null;
  showHover: (el: HTMLElement, term: string, definition: string) => void;
  hideHover: (term: string) => void;
  togglePinned: (el: HTMLElement, term: string, definition: string) => void;
}

const DEFAULT_ABBR_CTX: AbbreviationContextValue = {
  enabled: false,
  map: {},
  regex: null,
  showHover: () => undefined,
  hideHover: () => undefined,
  togglePinned: () => undefined,
};

const AbbreviationContext = createContext<AbbreviationContextValue>(DEFAULT_ABBR_CTX);

const WORD_CHAR_RE = /[A-Za-zÇĞİÖŞÜçğıöşü0-9]/;
const GLOSSARY_SECTION_HEADING_RE = /^#{1,6}\s+.*kısaltma/i;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function computeTooltipPosition(el: HTMLElement): {
  left: number;
  top: number;
  placement: 'above' | 'below';
} {
  const rect = el.getBoundingClientRect();
  const margin = 16;
  const approxHalfWidth = Math.min(160, Math.max(90, (window.innerWidth - margin * 2) / 2));
  const rawCenter = rect.left + rect.width / 2;
  const clampedLeft = Math.max(
    margin + approxHalfWidth,
    Math.min(window.innerWidth - margin - approxHalfWidth, rawCenter)
  );
  const placement: 'above' | 'below' = rect.top < 110 ? 'below' : 'above';
  const top = placement === 'above' ? rect.top - 8 : rect.bottom + 8;
  return { left: clampedLeft, top, placement };
}

export const AbbreviationProvider: React.FC<{
  enabled: boolean;
  abbreviations: Record<string, string>;
  children: React.ReactNode;
}> = ({ enabled, abbreviations, children }) => {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);

  const regex = useMemo(() => {
    if (!enabled) return null;
    const keys = Object.keys(abbreviations)
      .filter((k) => k.length >= 2 && Boolean(abbreviations[k]))
      .sort((a, b) => b.length - a.length);
    if (keys.length === 0) return null;
    try {
      return new RegExp(`(${keys.map(escapeRegexLiteral).join('|')})`, 'g');
    } catch {
      return null;
    }
  }, [enabled, abbreviations]);

  const showHover = useCallback((el: HTMLElement, term: string, definition: string) => {
    activeAnchorRef.current = el;
    const pos = computeTooltipPosition(el);
    setTooltip((prev) => {
      if (prev?.pinned && prev.term !== term) return prev;
      return { term, definition, ...pos, pinned: prev?.pinned && prev.term === term ? true : false };
    });
  }, []);

  const hideHover = useCallback((term: string) => {
    setTooltip((prev) => {
      if (!prev || prev.pinned || prev.term !== term) return prev;
      activeAnchorRef.current = null;
      return null;
    });
  }, []);

  const togglePinned = useCallback((el: HTMLElement, term: string, definition: string) => {
    setTooltip((prev) => {
      if (prev?.pinned && prev.term === term && activeAnchorRef.current === el) {
        activeAnchorRef.current = null;
        return null;
      }
      activeAnchorRef.current = el;
      const pos = computeTooltipPosition(el);
      return { term, definition, ...pos, pinned: true };
    });
  }, []);

  useEffect(() => {
    if (!enabled) {
      activeAnchorRef.current = null;
      setTooltip(null);
    }
  }, [enabled]);

  useEffect(() => {
    if (!tooltip) return;
    const close = () => {
      activeAnchorRef.current = null;
      setTooltip(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (activeAnchorRef.current && target && activeAnchorRef.current.contains(target)) {
        return;
      }
      if (target instanceof Element && target.closest('[data-abbr-tooltip="true"]')) {
        return;
      }
      close();
    };
    window.addEventListener('scroll', close, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('scroll', close);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [tooltip]);

  const ctxValue = useMemo<AbbreviationContextValue>(
    () => ({
      enabled: enabled && Boolean(regex),
      map: abbreviations,
      regex,
      showHover,
      hideHover,
      togglePinned,
    }),
    [enabled, abbreviations, regex, showHover, hideHover, togglePinned]
  );

  return (
    <AbbreviationContext.Provider value={ctxValue}>
      {children}
      {tooltip && enabled && (
        <div
          data-abbr-tooltip="true"
          role="tooltip"
          style={{
            left: `${tooltip.left}px`,
            top: `${tooltip.top}px`,
            transform: tooltip.placement === 'above' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
          }}
          className="fixed z-50 max-w-[min(320px,calc(100vw-32px))] rounded-xl border border-stone-200 bg-white px-3 py-2 text-left text-xs leading-snug text-stone-800 shadow-xl dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-bold text-clinic-teal dark:text-emerald-400">
              {tooltip.term}
            </span>
            {tooltip.pinned && (
              <button
                type="button"
                onClick={() => {
                  activeAnchorRef.current = null;
                  setTooltip(null);
                }}
                className="shrink-0 text-[10px] font-semibold text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                Kapat
              </button>
            )}
          </div>
          <div className="mt-0.5 text-stone-700 dark:text-stone-200">{tooltip.definition}</div>
        </div>
      )}
    </AbbreviationContext.Provider>
  );
};

const AbbreviationToken: React.FC<{
  term: string;
  definition: string;
}> = ({ term, definition }) => {
  const cloze = useClozeContext();
  const abbr = useContext(AbbreviationContext);

  if (cloze.active || !abbr.enabled) {
    return <>{term}</>;
  }

  return (
    <abbr
      tabIndex={0}
      aria-label={`${term}: ${definition}`}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') {
          abbr.showHover(e.currentTarget, term, definition);
        }
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') {
          abbr.hideHover(term);
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        abbr.togglePinned(e.currentTarget, term, definition);
      }}
      onFocus={(e) => abbr.showHover(e.currentTarget, term, definition)}
      onBlur={() => abbr.hideHover(term)}
      className="cursor-help rounded-[2px] border-b border-dotted border-clinic-teal/70 no-underline transition hover:bg-emerald-50/80 focus:bg-emerald-50/80 focus:outline-none dark:border-emerald-400/70 dark:hover:bg-emerald-950/50 dark:focus:bg-emerald-950/50"
    >
      {term}
    </abbr>
  );
};

function renderPlainTextWithAbbreviations(
  text: string,
  abbr: AbbreviationContextValue,
  allowAbbr: boolean,
  keyPrefix: string
): React.ReactNode {
  if (!allowAbbr || !abbr.enabled || !abbr.regex || !text) {
    return text;
  }

  const re = new RegExp(abbr.regex.source, 'g');
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const term = match[0];
    const end = start + term.length;

    const prevChar = start > 0 ? text[start - 1] : '';
    const nextChar = end < text.length ? text[end] : '';
    if ((prevChar && WORD_CHAR_RE.test(prevChar)) || (nextChar && WORD_CHAR_RE.test(nextChar))) {
      continue;
    }

    const definition = abbr.map[term];
    if (!definition) continue;

    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    nodes.push(
      <AbbreviationToken key={`${keyPrefix}-ab-${idx++}`} term={term} definition={definition} />
    );
    lastIndex = end;
  }

  if (nodes.length === 0) return text;
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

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

function renderInnerFormatting(
  text: string,
  abbr: AbbreviationContextValue,
  allowAbbr: boolean,
  keyPrefix = 'if'
): React.ReactNode {
  const parts = text.split(/(\$\$[^$\n]+\$\$|\$[^$\n]+\$|`[^`\n]+`|\*(?!\s)[^*\n]+?(?<!\s)\*)/g);
  return parts.map((p, i) => {
    if (!p) return null;
    if (p.startsWith('$$') && p.endsWith('$$') && p.length > 4) {
      return renderLatexInline(p.slice(2, -2), `${keyPrefix}-mi-${i}`);
    }
    if (p.startsWith('$') && p.endsWith('$') && p.length > 2) {
      return renderLatexInline(p.slice(1, -1), `${keyPrefix}-mi-${i}`);
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          key={`${keyPrefix}-ic-${i}`}
          className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[12px] dark:bg-stone-800"
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
      return (
        <em key={`${keyPrefix}-em-${i}`} className="italic">
          {renderPlainTextWithAbbreviations(
            p.slice(1, -1),
            abbr,
            allowAbbr,
            `${keyPrefix}-em-${i}`
          )}
        </em>
      );
    }
    return renderPlainTextWithAbbreviations(p, abbr, allowAbbr, `${keyPrefix}-tx-${i}`);
  });
}

function renderInlineTokens(
  rawText: string,
  abbr: AbbreviationContextValue,
  allowAbbr: boolean,
  keyPrefix = 'in'
): React.ReactNode {
  const text = cleanStrayBoldMarkers(rawText);
  const parts = text.split(TOKEN_RE);
  return parts.map((p, i) => {
    if (!p) return null;
    if (p.startsWith('$$') && p.endsWith('$$') && p.length > 4) {
      return renderLatexInline(p.slice(2, -2), `${keyPrefix}-m-${i}`);
    }
    if (p.startsWith('$') && p.endsWith('$') && p.length > 2) {
      return renderLatexInline(p.slice(1, -1), `${keyPrefix}-m-${i}`);
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code
          key={`${keyPrefix}-c-${i}`}
          className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[12px] text-stone-800 dark:bg-stone-800 dark:text-stone-200"
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith('***') && p.endsWith('***') && p.length > 6) {
      return (
        <ClozeChip key={`${keyPrefix}-bi-${i}`} variant="boldItalic">
          {renderInnerFormatting(p.slice(3, -3), abbr, allowAbbr, `${keyPrefix}-bi-${i}`)}
        </ClozeChip>
      );
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return (
        <ClozeChip key={`${keyPrefix}-b-${i}`} variant="bold">
          {renderInnerFormatting(p.slice(2, -2), abbr, allowAbbr, `${keyPrefix}-b-${i}`)}
        </ClozeChip>
      );
    }
    if (p.startsWith('{{') && p.endsWith('}}') && p.length > 4) {
      return (
        <ClozeChip key={`${keyPrefix}-cl-${i}`} variant="cloze">
          {renderInnerFormatting(p.slice(2, -2), abbr, allowAbbr, `${keyPrefix}-cl-${i}`)}
        </ClozeChip>
      );
    }
    if (p.startsWith('==') && p.endsWith('==') && p.length > 4) {
      return (
        <ClozeChip key={`${keyPrefix}-hl-${i}`} variant="highlight">
          {renderInnerFormatting(p.slice(2, -2), abbr, allowAbbr, `${keyPrefix}-hl-${i}`)}
        </ClozeChip>
      );
    }
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
      return (
        <em key={`${keyPrefix}-it-${i}`} className="italic">
          {renderInnerFormatting(p.slice(1, -1), abbr, allowAbbr, `${keyPrefix}-it-${i}`)}
        </em>
      );
    }
    return renderPlainTextWithAbbreviations(p, abbr, allowAbbr, `${keyPrefix}-t-${i}`);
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
  const abbr = useContext(AbbreviationContext);
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let inGlossarySection = false;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();
    const allowAbbr = !inGlossarySection;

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
                    {renderInlineTokens(h, abbr, allowAbbr, `th-${i}-${hIdx}`)}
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
                      {renderInlineTokens(row[cIdx] ?? '', abbr, allowAbbr, `td-${i}-${rIdx}-${cIdx}`)}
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
      inGlossarySection = GLOSSARY_SECTION_HEADING_RE.test(trimmed);
      elements.push(
        <h5
          key={`h4-${i}`}
          className="pt-1.5 text-sm font-bold text-stone-900 dark:text-stone-100"
        >
          {renderInlineTokens(trimmed.slice(5), abbr, !inGlossarySection, `h4-${i}`)}
        </h5>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      inGlossarySection = GLOSSARY_SECTION_HEADING_RE.test(trimmed);
      elements.push(
        <h4
          key={`h3-${i}`}
          className="pt-2 text-base font-semibold text-clinic-teal dark:text-emerald-400"
        >
          {renderInlineTokens(trimmed.slice(4), abbr, !inGlossarySection, `h3-${i}`)}
        </h4>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      inGlossarySection = GLOSSARY_SECTION_HEADING_RE.test(trimmed);
      elements.push(
        <h3
          key={`h2-${i}`}
          className="pt-2 text-lg font-bold text-stone-900 dark:text-stone-100"
        >
          {renderInlineTokens(trimmed.slice(3), abbr, !inGlossarySection, `h2-${i}`)}
        </h3>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      inGlossarySection = GLOSSARY_SECTION_HEADING_RE.test(trimmed);
      elements.push(
        <h2
          key={`h1-${i}`}
          className="pt-2 text-lg font-extrabold text-clinic-teal dark:text-emerald-300"
        >
          {renderInlineTokens(trimmed.slice(2), abbr, !inGlossarySection, `h1-${i}`)}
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
          {renderInlineTokens(trimmed.slice(2), abbr, allowAbbr, `bq-${i}`)}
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
          <span className="min-w-0 flex-1">
            {renderInlineTokens(bulletMatch[2], abbr, allowAbbr, `ul-${i}`)}
          </span>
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
          <span className="min-w-0 flex-1">
            {renderInlineTokens(numMatch[3], abbr, allowAbbr, `ol-${i}`)}
          </span>
        </div>
      );
      i += 1;
      continue;
    }

    elements.push(
      <p key={`p-${i}`}>{renderInlineTokens(trimmed, abbr, allowAbbr, `p-${i}`)}</p>
    );
    i += 1;
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed text-stone-800 dark:text-stone-200">
      {elements}
    </div>
  );
};
