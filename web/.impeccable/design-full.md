---
name: RAG Engine
description: Answers cut from the source. Every sentence of an answer points at the sentence it was lifted from.
colors:
  ground: "#ecede8"
  ink: "#141515"
  muted: "#565a5c"
  line: "#c6c8c2"
  paper: "#f6f6f2"
  highlighter: "#f1df4f"
  signal-red: "#d7261b"
  alert: "#9c2f1b"
  sky-top: "#7fa9d6"
  sky-low: "#d9e6ef"
typography:
  display:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(44px, 8.6vw, 132px)"
    fontWeight: 500
    lineHeight: 0.95
    letterSpacing: "-0.045em"
  numeral:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(56px, 7vw, 112px)"
    fontWeight: 700
    lineHeight: 0.74
    letterSpacing: "-0.05em"
  figure:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(40px, 4.4vw, 68px)"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(26px, 2.6vw, 34px)"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  lead:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(19px, 1.5vw, 22px)"
    lineHeight: 1.45
  body:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "17px"
    lineHeight: 1.55
  reading:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "17px"
    lineHeight: 1.55
  label:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "13px"
rounded:
  sm: "2px"
spacing:
  gutter: "24px"
  margin: "clamp(20px, 3.2vw, 40px)"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    rounded: "{rounded.sm}"
    padding: "0 18px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.highlighter}"
    textColor: "{colors.ink}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
    height: "32px"
  chip-hover:
    backgroundColor: "{colors.highlighter}"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "44px"
  notice:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "10px 14px"
  delete-armed:
    backgroundColor: "{colors.alert}"
    textColor: "{colors.paper}"
---

# Design System: RAG Engine

## Overview

**Creative North Star: "Marginalia, set Swiss"**

A reader's annotated photocopy laid on a strict Swiss grid. The answer reads like a page; its
sources sit in the margin; a yellow highlighter runs across the exact sentence each claim came
from. Grotesk type set large and flush left, hairlines, square corners and real numbers carry the
Swiss half. One surreal object carries the other: on the home page a sentence is cut out of a
page of the Node.js docs and floats above it, and the hole it leaves shows open sky. The 404 shows
the same page with the hole and no sentence.

The surreal stays a single moment. Ask, Documents and Evals are working tools and stay quiet:
Swiss only. Rejected on purpose: chat bubbles and chat history, gradients, glass, cards as page
structure, cream-and-terracotta editorial, a loader, WebGL.

**Key Characteristics:**
- 12-column grid, flush-left display type with optical negative indent.
- Three inks with fixed jobs: black for text, yellow only for quotation and focus, red only for large step numerals.
- Real figures from real runs, set large (1,829 passages, 11 ms, 91.2%, MRR 0.721).
- One signature object (the lifted sentence); everything else is hairlines and type.

## Colors

Photocopy paper, ink, one highlighter and one Swiss signal red; a cool grey ground, not cream.

### Primary
- **Ink** (#141515): all text, primary buttons, rules, focus outlines.
- **Highlighter** (#f1df4f): quoted sentences, the current-nav mark, hover fills, focus fills. Never body text, never a background panel.

### Secondary
- **Signal red** (#d7261b): the large step numerals on the home page, the Ask pipeline step numbers and the recording dot. Only at 24 px and up; never small text.

### Neutral
- **Ground** (#ecede8): the page.
- **Paper** (#f6f6f2): fields, notices, the floating sheet; one step lighter than the ground.
- **Muted** (#565a5c): secondary text, meets AA on ground.
- **Line** (#c6c8c2): hairlines, field and chip borders.
- **Alert** (#9c2f1b): failed documents, errors, the armed delete button.
- **Sky** (#7fa9d6 to #d9e6ef): only inside the hole in the lifted sheet.

### Named Rules
**The Highlighter Rule.** Yellow means "this was quoted" or "you are here". If it marks anything else, remove it.
**The Red Is Big Rule.** Red appears only as large numerals or the recording dot; it never carries meaning alone.

## Typography

**Display and UI:** Schibsted Grotesk (via next/font), falling back to Helvetica Neue and Arial. A grotesk with enough weight contrast for poster headlines and dense tables alike.
**Reading:** Newsreader, falling back to Georgia. Used for answers and the source sheet, because they are reading text.

### Hierarchy
- **Display** (500, clamp 44 to 132 px, 0.95, -0.045em): one per page, the h1, balanced, negative left indent of 0.05em.
- **Numeral** (700, clamp 56 to 112 px, 0.74, -0.05em, signal red): walkthrough step numbers.
- **Figure** (500, clamp 40 to 68 px, 1, -0.04em): the real measurement beside each step. Proportional figures; tabular figures spread the comma in this face.
- **Headline** (500, clamp 26 to 34 px, 1.1, -0.025em): section heads.
- **Lead** (clamp 19 to 22 px, 1.45, muted, 34em measure).
- **Body** (17 px, 1.55): UI copy; walkthrough body capped at 56ch.
- **Reading** (Newsreader 17 px, 1.55): answer text.
- **Label** (13 px): meta, captions, table heads.

## Layout

12 columns, 24 px gutter, outer margin clamp(20 px, 3.2vw, 40 px). The home hero puts display
type in columns 1 to 6 and the lifted sheet in 8 to 12. Walkthrough steps: numeral in columns 1 to
2, title and body in 3 to 7, figure from 9. Ask: answer in 1 to 7, sources in the margin 9 to 12.
Breakpoints: 1100, 1000, 900, 810, 600 and 480 px. Under 810 px the margin becomes footnotes and
a tapped citation opens its source inline under the paragraph. Under 600 px the nav shortens
"How it works" to "How". The answer area reserves 75vh once a question is asked, so the replay
never shifts layout.

## Elevation & Depth

Flat everywhere except the signature object. The page uses hairlines and the paper/ground step,
never cards with shadows.

**Shadow Vocabulary**
- Sheet: `0 1px 0 var(--line), 0 30px 60px -30px rgb(20 21 21 / 0.35)`. The page lying on the desk.
- Lifted strip: `0 46px 40px -26px rgb(20 21 21 / 0.42)`. A long soft shadow, so the sentence reads as floating well above the page.
- Hole: `inset 0 2px 3px rgb(0 0 0 / 0.28)`. The cut edge.

**The Only Thing That Floats Rule.** Shadows belong to the lifted sentence and its sheet. Nothing else gets one.

## Shapes

One radius: 2 px on buttons, fields, chips and notices. The page, rules and highlights have no
radius; a highlight is ink, not a pill. Notices use a full hairline box, never a bar down one
side. The sheet and strip are rotated a degree or two, never rounded.

## Components

**Buttons.** Solid ink rectangles, 44 px tall. Hover and keyboard focus swipe a highlighter fill
in from the left (transform scaleX, 220 ms, ease-out) and the label turns ink. Press scales to
0.97 over 160 ms. Disabled at 45% opacity. The quiet variant is an ink outline on transparent. On
touch screens the hover swipe is turned off so a tap never leaves it stuck.

**Chips** (example questions). Square, hairline border, 32 px tall, 14 px text. Hover fills with
the highlighter; press scales to 0.97. Four on phones, then "N more recorded questions".

**Citations** ([n]). A boxed number in the answer. Pointing or focusing it sweeps the
highlighter across that source's quoted sentences, line by line (background-size, 520 ms).

**Fields.** Paper fill, line border, 2 px ink outline on focus.

**Navigation.** Text links top right; the current page carries a highlighter underline that
slides between links with a view transition.

**Notices.** Paper fill, full hairline box, 10 by 14 px padding; alert tone swaps the border to alert red.

**Delete.** Two presses: the first arms it ("Confirm delete", alert fill), the second deletes. Hidden in the recorded walkthrough.

**Lifted sheet (signature).** A page of stream.md with one sentence cut out. The sentence floats
above it as a rotated strip with its citation number and a highlighter stroke; the hole shows
sky with drifting clouds. The sheet is decoration: it cannot be selected and the hole holds no
text. The strip levitates slowly (7 s) and the clouds drift (26 s); both stop under reduced
motion. The 404 uses the same sheet with no strip.

## Motion

CSS transitions only, one ease (`cubic-bezier(0.22, 1, 0.36, 1)`), 220 ms for small things and
520 ms for the highlighter sweep, 160 ms for presses. Only transform, opacity and background-size
animate. At rest the tools are still; only the home sheet breathes. Under reduced motion
highlights appear at once and nothing moves.

## Do's and Don'ts

- Do use real numbers from real runs. Don't round them into marketing claims.
- Do keep yellow for quotation and position. Don't use it as decoration.
- Do keep red large. Don't set small text in it.
- Do keep the surreal to the lifted sentence. Don't add a second surreal object.
- Don't add cards, gradients, glass, chat bubbles or side-bar accents.

## Origin: brief and concept

### Brief

The UI for an open-source retrieval engine. Visitors are developers and hiring managers reading
the repo, and the owner testing their own documents. Its job: ask a question and trust the
answer, because every claim points at the sentence it came from. Also: add documents, and see
what the evals measured. It is a tool, so the craft goes into type, layout and one signature
interaction. There is no loader and no WebGL.

### Concepts considered

| Concept | Anchor | Original | Fit | Code | Portable (low is good) |
|---|---|---|---|---|---|
| **Marginalia**: the answer is a page; its sources sit in the margin, and a citation runs a highlighter over the exact sentence it quotes | Claude's citations return the quoted sentences, so the highlight is literal, not decorative | 4 | 5 | 5 | 1 |
| Switchboard: retrieval as patch cables from question to passages | Hybrid search joins two retrievers | 4 | 3 | 3 | 3 |
| Index cards: each passage a card pulled from a drawer | Chunks are stored by heading path, like a card catalogue | 3 | 3 | 4 | 3 |

Picked **Marginalia**: the engine's whole promise is "every claim points at real text", and a
highlighter over the real quoted sentence is that promise made visible.

### Concept card

```
Idea:        An answer you read like a page, with each source in the margin, marked where it was quoted.
Metaphor:    A reader's annotated photocopy: margin notes and a yellow highlighter.
Signature:   Pointing at or focusing [n] sweeps the highlighter across that source's quoted sentences, line by line.
Emotion:     Calm and certain. Nothing is hidden; you can check every claim.
Motion verb: Swipe like a highlighter: left to right, quick start, soft stop.
Screenshot:  The answer column, a citation pressed, and its margin note half-highlighted.
```

### Original composition (Ask, before the walkthrough)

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
