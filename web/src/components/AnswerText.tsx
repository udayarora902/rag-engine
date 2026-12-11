'use client';

import { Fragment, type ReactNode } from 'react';

interface Props {
  text: string;
  active: number | null;
  onCite: (n: number, how: 'enter' | 'leave' | 'press') => void;
}

/** Inline pieces: [n] citation markers and `code`; everything else stays plain text. */
function inline(text: string, props: Props, key: string): ReactNode[] {
  return text.split(/(\[\d+\]|`[^`]+`)/g).map((part, i) => {
    const cite = part.match(/^\[(\d+)\]$/);
    if (cite) {
      const n = Number(cite[1]);
      return (
        <button
          key={`${key}-${i}`}
          type="button"
          className="cite"
          data-on={props.active === n}
          aria-controls={`note-${n}`}
          aria-label={`Source ${n}`}
          onPointerEnter={(e) => e.pointerType === 'mouse' && props.onCite(n, 'enter')}
          onPointerLeave={(e) => e.pointerType === 'mouse' && props.onCite(n, 'leave')}
          onFocus={() => props.onCite(n, 'enter')}
          onBlur={() => props.onCite(n, 'leave')}
          onClick={() => props.onCite(n, 'press')}
        >
          {n}
        </button>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={`${key}-${i}`}>{part.slice(1, -1)}</code>;
    return <Fragment key={`${key}-${i}`}>{part.replace(/\*\*/g, '')}</Fragment>;
  });
}

/**
 * Claude is asked for plain prose, but short lists and code examples happen. Fenced code
 * becomes a code block (with the markers that cite it underneath), blank lines split
 * paragraphs, and runs of "- " or "1. " lines become lists.
 */
export function AnswerText(props: Props) {
  const parts = props.text.trim().split(/(```[\w-]*\n[\s\S]*?```\n?(?:\[\d+\])*)/g);
  return (
    <>
      {parts.map((part, p) => {
        const fence = part.match(/^```([\w-]*)\n([\s\S]*?)```\n?((?:\[\d+\])*)$/);
        if (fence) {
          return (
            <figure key={p} className="answer-code">
              <pre>
                <code data-lang={fence[1] || undefined}>{fence[2]!.replace(/\n$/, '')}</code>
              </pre>
              {fence[3] && <figcaption>From {inline(fence[3], props, `${p}-c`)}</figcaption>}
            </figure>
          );
        }
        return prose(part, props, String(p));
      })}
    </>
  );
}

function prose(text: string, props: Props, key: string) {
  const blocks = text.trim().split(/\n{2,}/).filter(Boolean);
  return blocks.map((block, b) => {
    const lines = block.split('\n');
    const bullet = lines.every((l) => /^\s*[-*]\s+/.test(l));
    const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
    const k = `${key}-${b}`;
    if (lines.length > 1 && (bullet || numbered)) {
      const Tag = numbered ? 'ol' : 'ul';
      return (
        <Tag key={k}>
          {lines.map((l, i) => (
            <li key={i}>{inline(l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''), props, `${k}-${i}`)}</li>
          ))}
        </Tag>
      );
    }
    return <p key={k}>{inline(block.replace(/\n/g, ' '), props, k)}</p>;
  });
}
