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

const ClozeChip: React.FC<{ text: string; variant: 'bold' | 'cloze' | 'highlight' }> = ({
  text,
  variant,
}) => {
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
      return <strong className="font-semibold text-stone-900 dark:text-white">{text}</strong>;
    }
    return (
      <mark className="rounded bg-amber-100/80 px-1 font-medium text-stone-900 dark:bg-amber-900/50 dark:text-amber-100">
        {text}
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
        revealed
          ? 'bg-emerald-100 text-clinic-teal dark:bg-emerald-950/70 dark:text-emerald-300'
          : 'select-none bg-amber-200/85 text-transparent blur-[5px] hover:bg-amber-300/80 dark:bg-amber-900/70'
      }`}
    >
      {text}
    </button>
  );
};

interface Props {
  content: string;
}

export const MarkdownBlock: React.FC<Props> = ({ content }) => {
  const lines = content.split('\n');
  return (
    <div className="space-y-2 text-sm leading-relaxed text-stone-800 dark:text-stone-200">
      {lines.map((raw, idx) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="pt-2 text-base font-semibold text-clinic-teal dark:text-emerald-400">
              {renderInlineTokens(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="pt-2 text-lg font-bold text-stone-900 dark:text-stone-100">
              {renderInlineTokens(line.slice(3))}
            </h3>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex gap-2 pl-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-clinic-amber" />
              <span>{renderInlineTokens(line.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineTokens(line)}</p>;
      })}
    </div>
  );
};

function renderInlineTokens(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|\{\{[^}]+\}\}|==[^=]+==)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return <ClozeChip key={i} text={p.slice(2, -2)} variant="bold" />;
    }
    if (p.startsWith('{{') && p.endsWith('}}') && p.length > 4) {
      return <ClozeChip key={i} text={p.slice(2, -2)} variant="cloze" />;
    }
    if (p.startsWith('==') && p.endsWith('==') && p.length > 4) {
      return <ClozeChip key={i} text={p.slice(2, -2)} variant="highlight" />;
    }
    return p;
  });
}
