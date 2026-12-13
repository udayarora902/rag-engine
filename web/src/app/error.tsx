'use client';

import Link from 'next/link';
import { useEffect } from 'react';

// Catches a crash while rendering any page, keeps the nav and layout, and offers a way back.
// The digest is the only detail shown: stack traces stay in the server log.
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="wrap lost">
      <h1 className="display">Something broke.</h1>
      <p className="lead">This page hit an error while loading. Trying again usually fixes it.</p>
      <p className="lost-actions">
        <button type="button" className="btn" onClick={reset}>
          Try again
        </button>{' '}
        <Link className="btn btn-quiet" href="/">
          Back to the walkthrough
        </Link>
      </p>
      {error.digest && <p className="meta">Reference: {error.digest}</p>}
    </div>
  );
}
