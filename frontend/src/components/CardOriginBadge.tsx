import React from 'react';
import type { Flashcard } from '../types';

export const CardOriginBadge: React.FC<{ card: Flashcard }> = ({ card }) => {
  if (card.similar_to_period) {
    return (
      <span className="rounded-md bg-violet-100 px-2 py-0.5 font-semibold text-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
        {card.similar_to_period} Benzeri
      </span>
    );
  }

  const periodText = card.exam_period || (card.exam_year ? String(card.exam_year) : '');
  if (card.source_type === 'cikmis') {
    return (
      <span className="rounded-md bg-stone-100 px-2 py-0.5 font-semibold text-stone-800 dark:bg-stone-800 dark:text-stone-200">
        {periodText ? `${periodText} Çıkmış` : 'Çıkmış'}
      </span>
    );
  }

  return (
    <span className="rounded-md bg-stone-100 px-2 py-0.5 font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">
      {card.source_type === 'sozlu' ? 'Sözlü' : 'Ders Notu'}
    </span>
  );
};
