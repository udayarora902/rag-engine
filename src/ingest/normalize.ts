/**
 * Make text safe to store and consistent to chunk: NFC, \n line endings, no
 * control characters. Postgres rejects NUL in text columns, so it must go.
 */
export function normalizeText(input: string): string {
  return input
    .toWellFormed()
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/** Collapse runs of spaces and blank lines in prose. Never use on code. */
export function collapseWhitespace(input: string): string {
  return input
    .replace(/\u00A0/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
