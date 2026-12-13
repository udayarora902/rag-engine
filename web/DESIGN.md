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

<!-- impeccable:design-map -->
Name: RAG Engine
Colors: ground #ecede8, ink #141515, muted #565a5c, line #c6c8c2, paper #f6f6f2, highlighter #f1df4f, signal-red #d7261b, alert #9c2f1b, sky-top #7fa9d6, sky-low #d9e6ef
Fonts: Schibsted Grotesk (display, numeral, figure, headline, lead, body, label); Newsreader (reading)
Type sizes: display clamp(44px, 8.6vw, 132px), numeral clamp(56px, 7vw, 112px), figure clamp(40px, 4.4vw, 68px), headline clamp(26px, 2.6vw, 34px), lead clamp(19px, 1.5vw, 22px), body 17px (+2 more in the frontmatter)
Spacing: gutter 24px, margin clamp(20px, 3.2vw, 40px)
Radius: sm 2px
North Star: "Marginalia, set Swiss"
Rules:
- The Highlighter Rule. Yellow means "this was quoted" or "you are here".
- The Red Is Big Rule. Red appears only as large numerals or the recording dot; it never carries meaning alone.
- The Only Thing That Floats Rule. Shadows belong to the lifted sentence and its sheet.
Don't:
- Don't add cards, gradients, glass, chat bubbles or side-bar accents.
Do:
- Do use real numbers from real runs.
- Do keep yellow for quotation and position.
- Do keep red large.
- Do keep the surreal to the lifted sentence.
Full: .impeccable/design-full.md (read a section when you need its detail)
