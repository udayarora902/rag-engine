# RAG Engine web: design

## Brief

The UI for an open-source retrieval engine. Visitors are developers and hiring managers reading
the repo, and the owner testing their own documents. Its job: ask a question and trust the
answer, because every claim points at the sentence it came from. Also: add documents, and see
what the evals measured. It is a tool, so the craft goes into type, layout and one signature
interaction. There is no loader and no WebGL.

## Concepts considered

| Concept | Anchor | Original | Fit | Code | Portable (low is good) |
|---|---|---|---|---|---|
| **Marginalia**: the answer is a page; its sources sit in the margin, and a citation runs a highlighter over the exact sentence it quotes | Claude's citations return the quoted sentences, so the highlight is literal, not decorative | 4 | 5 | 5 | 1 |
| Switchboard: retrieval as patch cables from question to passages | Hybrid search joins two retrievers | 4 | 3 | 3 | 3 |
| Index cards: each passage a card pulled from a drawer | Chunks are stored by heading path, like a card catalogue | 3 | 3 | 4 | 3 |

Picked **Marginalia**: the engine's whole promise is "every claim points at real text", and a
highlighter over the real quoted sentence is that promise made visible.

## Concept card

```
Idea:        An answer you read like a page, with each source in the margin, marked where it was quoted.
Metaphor:    A reader's annotated photocopy: margin notes and a yellow highlighter.
Signature:   Pointing at or focusing [n] sweeps the highlighter across that source's quoted sentences, line by line.
Emotion:     Calm and certain. Nothing is hidden; you can check every claim.
Motion verb: Swipe like a highlighter: left to right, quick start, soft stop.
Screenshot:  The answer column, a citation pressed, and its margin note half-highlighted.
```

## System

**Palette** (photocopy paper, ink and one highlighter; cool grey ground on purpose, not cream)

| Role | Hex | Use |
|---|---|---|
| ground | `#ECEDE8` | page |
| ink | `#141515` | text, buttons |
| muted | `#565A5C` | secondary text (AA on ground) |
| line | `#C6C8C2` | hairlines, field borders |
| accent | `#F1DF4F` | highlighter only: quoted text, focus ring fill, current nav mark |
| alert | `#9C2F1B` | failed documents, errors |

**Type**: Schibsted Grotesk (UI, display, numbers with tabular figures) and Newsreader (the
answer itself, because it is reading text). Display tracking -0.035em at 64 px and up,
-0.02em at 32 px. Body 17 px / 1.55. Meta 13 px.

**Grid**: 12 columns, 24 px gutter, 40 px outer margin (20 px on phones). The answer spans
columns 1 to 7, the margin 9 to 12. On phones the margin becomes footnotes under the answer.

**Shape**: 2 px radius on fields and buttons, none on the page. Highlights have no radius,
like real ink.

**Motion**: CSS transitions only, one ease (`cubic-bezier(0.22, 1, 0.36, 1)`), 220 ms for small
things and 520 ms for the highlighter sweep. No animation library: nothing here needs a
timeline, so GSAP and smooth scrolling would be weight without a job. The highlighter animates `background-size` on an inline element so the sweep follows
each wrapped line; it is paint-only and never affects layout. Everything else is transform and
opacity. Under reduced motion highlights appear at once.

**Hover and focus**: primary buttons swipe a highlighter fill in from the left. Nav links draw a
highlighter underline. Citations swipe their own source. Focus uses the same yellow, plus a 2 px
ink outline so it never relies on colour alone.

**At rest**: still, by decision. It is a reading tool; motion only answers the visitor. The
question field's caret is the one thing alive on an empty page.

## Composition

```
Ask (empty)                          Ask (answered)
+------------------------------+     +------------------------------+
| RAG Engine        Ask Docs Ev|     | RAG Engine        Ask Docs Ev|
|                              |     | [question, smaller]          |
| Ask the documents.           |     | retrieve 18 ms  rerank 0.7 s |
| [ big question field       ] |     |                              |
| try: 4 real example questions|     | answer text in Newsreader [1]| [1] Stream > writable.write
|                              |     | more text [2]                | "quoted sentence highlighted"
| 12 documents, 1,914 passages |     | all 8 passages (disclosure)  | [2] ...
+------------------------------+     +------------------------------+

Documents: add bar (URL field + file button), then an index table (title, format, passages, status).
Evals: one big ranked list of retrievers with MRR bars; head-to-head question list; run comparison.
```

**Genericness test**: a generic model would build a chat window with bubbles. Changed: no
bubbles and no chat history. One question, one page, answers set as reading text with a real
margin.
