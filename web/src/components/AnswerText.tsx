"use client";

import { Fragment, type ReactNode } from "react";

interface Props {
  text: string;
  active: number | null;
  onCite: (n: number, how: "enter" | "leave" | "press") => void;
  /** The source opened by a tap; on phones its note opens right under the block that cites it. */
  pinned?: number | null;
  renderNote?: (n: number) => ReactNode;
}

/** Tracks whether the pinned note has been placed, so it opens under the first block citing it only. */
interface Place {
  done: boolean;
}

function inlineNote(
  block: string,
  props: Props,
  place: Place,
  key: string,
): ReactNode {
  const n = props.pinned;
  if (n == null || place.done || !props.renderNote || !block.includes(`[${n}]`))
    return null;
  place.done = true;
  return (
    <aside
      key={`${key}-note`}
      className="note-inline"
      aria-label={`Source ${n}`}
    >
      {props.renderNote(n)}
    </aside>
  );
}

const CITE = /^\[(\d+)\]$/;

function citeButton(n: number, props: Props, key: string) {
  return (
    <button
      key={key}
      type="button"
      className="cite"
      data-n={n}
      data-on={props.active === n}
      aria-controls={`note-${n}`}
      aria-label={`Source ${n}`}
      onPointerEnter={(e) =>
        e.pointerType === "mouse" && props.onCite(n, "enter")
      }
      onPointerLeave={(e) =>
        e.pointerType === "mouse" && props.onCite(n, "leave")
      }
      onFocus={() => props.onCite(n, "enter")}
      onBlur={() => props.onCite(n, "leave")}
      onClick={() => props.onCite(n, "press")}
    >
      {n}
    </button>
  );
}

/**
 * Inline pieces: `code`, and [n] markers. The text since the previous marker is the claim
 * those markers back, so it is wrapped to be marked whenever one of its sources is active.
 */
function inline(text: string, props: Props, key: string): ReactNode[] {
  const parts = text.split(/(\[\d+\]|`[^`]+`)/g);
  const out: ReactNode[] = [];
  let claim: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!CITE.test(part)) {
      if (!part) continue;
      claim.push(
        part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
          <code key={`${key}-${i}`}>{part.slice(1, -1)}</code>
        ) : (
          part.replace(/\*\*/g, "")
        ),
      );
      continue;
    }
    // A run of markers, possibly with empty strings between them: [1][2]
    const ns: number[] = [];
    let j = i;
    for (; j < parts.length && (parts[j] === "" || CITE.test(parts[j]!)); j++) {
      const m = parts[j]!.match(CITE);
      if (m) ns.push(Number(m[1]));
    }
    // Punctuation closing the previous claim stays outside this one.
    const first = claim[0];
    if (typeof first === "string") {
      const lead = first.match(/^[\s.,;:!?)\]]+/)?.[0] ?? "";
      if (lead) {
        out.push(lead);
        claim[0] = first.slice(lead.length);
      }
    }
    out.push(
      <span
        key={`${key}-c${i}`}
        className="claim"
        data-on={props.active !== null && ns.includes(props.active)}
      >
        {claim}
      </span>,
      ...ns.map((n, k) => citeButton(n, props, `${key}-${i}-${k}`)),
    );
    claim = [];
    i = j - 1;
  }
  out.push(
    ...claim.map((c, k) =>
      typeof c === "string" ? <Fragment key={`${key}-t${k}`}>{c}</Fragment> : c,
    ),
  );
  return out;
}

/**
 * Claude is asked for plain prose, but short lists and code examples happen. Fenced code
 * becomes a code block (with the markers that cite it underneath), blank lines split
 * paragraphs, and runs of "- " or "1. " lines become lists.
 */
export function AnswerText(props: Props) {
  const parts = props.text
    .trim()
    .split(/(```[\w-]*\n[\s\S]*?```\n?(?:\[\d+\])*)/g);
  const place: Place = { done: false };
  return (
    <>
      {parts.map((part, p) => {
        const fence = part.match(
          /^```([\w-]*)\n([\s\S]*?)```\n?((?:\[\d+\])*)$/,
        );
        if (fence) {
          return (
            <Fragment key={p}>
              <figure className="answer-code">
                {/* Above the code, so the source note lines up with the top of the example. */}
                {fence[3] && (
                  <figcaption>
                    From {inline(fence[3], props, `${p}-c`)}
                  </figcaption>
                )}
                <pre>
                  <code data-lang={fence[1] || undefined}>
                    {fence[2]!.replace(/\n$/, "")}
                  </code>
                </pre>
              </figure>
              {inlineNote(fence[3] ?? "", props, place, String(p))}
            </Fragment>
          );
        }
        return prose(part, props, String(p), place);
      })}
    </>
  );
}

function prose(text: string, props: Props, key: string, place: Place) {
  const blocks = text
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean);
  return blocks.map((block, b) => {
    const lines = block.split("\n");
    const bullet = lines.every((l) => /^\s*[-*]\s+/.test(l));
    const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
    const k = `${key}-${b}`;
    if (lines.length > 1 && (bullet || numbered)) {
      const Tag = numbered ? "ol" : "ul";
      return (
        <Fragment key={k}>
          <Tag>
            {lines.map((l, i) => (
              <li key={i}>
                {inline(
                  l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ""),
                  props,
                  `${k}-${i}`,
                )}
              </li>
            ))}
          </Tag>
          {inlineNote(block, props, place, k)}
        </Fragment>
      );
    }
    return (
      <Fragment key={k}>
        <p>{inline(block.replace(/\n/g, " "), props, k)}</p>
        {inlineNote(block, props, place, k)}
      </Fragment>
    );
  });
}
