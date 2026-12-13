import { ViewTransition, type ReactNode } from 'react';

/**
 * Every page title shares one view-transition name, so navigating morphs the old title into
 * the new one while the rest of the page crossfades.
 */
export function Title({ children }: { children: ReactNode }) {
  return (
    <ViewTransition name="page-title">
      <h1 className="display">{children}</h1>
    </ViewTransition>
  );
}

/** A word in a title, struck once with the highlighter when the page arrives. */
export function Marked({ children }: { children: ReactNode }) {
  return <span className="hl hl-intro">{children}</span>;
}
