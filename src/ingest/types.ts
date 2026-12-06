export type Format = 'markdown' | 'html' | 'pdf' | 'text';

/** One paragraph, list, table or code block, with the headings it sits under. */
export interface Block {
  headingPath: string[];
  text: string;
  page?: number;
  code?: boolean;
}

export interface Parsed {
  title?: string;
  blocks: Block[];
}

/** A failure that retrying will not fix: bad input rather than a flaky dependency. */
export class PermanentError extends Error {
  override name = 'PermanentError';
}
