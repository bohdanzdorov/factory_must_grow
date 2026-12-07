import type { ReactNode } from 'react';
import { tagTone, type Tone } from '../../lib/tones';

// A status tag: a square outlined label in the tone's colour, with an optional symbol before it.
export function StatusTag({
  tone,
  symbol,
  title,
  className = '',
  children,
}: {
  tone: Tone;
  symbol?: string;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`tag ${tagTone[tone]} ${className}`} title={title}>
      {symbol && <span aria-hidden>{symbol}</span>}
      {children}
    </span>
  );
}
