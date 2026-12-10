'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addFile, addUrl, ApiError, listDocuments, type RagDocument } from '@/lib/api';
import { Marked, Title } from './Title';

const ACCEPT = '.md,.markdown,.html,.htm,.pdf,.txt,text/markdown,text/html,application/pdf,text/plain';
const MAX_MB = 20;

const STATUS_LABEL: Record<RagDocument['status'], string> = {
  queued: 'Queued',
  processing: 'Reading',
  ready: 'Ready',
  failed: 'Failed',
};

/** host/…/file.md: enough to recognise a source on one line. */
function shortUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts.length > 1 ? `${u.host.replace(/^(www|raw)\./, '')} › ${parts.at(-1)}` : `${u.host}${u.pathname}`;
  } catch {
    return raw;
  }
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function DocumentsView() {
  const [docs, setDocs] = useState<RagDocument[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'alert'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const { items } = await listDocuments();
      setDocs(items);
      setLoadError(null);
    } catch (err) {
      setLoadError((err as ApiError).message);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    listDocuments()
      .then(({ items }) => alive && setDocs(items))
      .catch((err: ApiError) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  // Poll only while something is still being read, and not in a background tab.
  const working = docs?.some((d) => d.status === 'queued' || d.status === 'processing') ?? false;
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 2000);
    return () => clearInterval(id);
  }, [working, refresh]);

  const submit = async (send: () => Promise<RagDocument>) => {
    setSending(true);
    setMessage(null);
    try {
      const doc = await send();
      const already = doc.status === 'ready';
      setMessage({
        tone: 'ok',
        text: already ? `“${doc.title}” is already here and ready.` : `Added “${doc.title}”. It will be searchable once it shows Ready.`,
      });
      setUrl('');
      await refresh();
    } catch (err) {
      const e = err as ApiError;
      setMessage({ tone: 'alert', text: e.status === 401 ? 'This server needs an ingest token to add documents.' : e.message });
    } finally {
      setSending(false);
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      setMessage({ tone: 'alert', text: `“${file.name}” is ${size(file.size)}. The limit is ${MAX_MB} MB.` });
    } else void submit(() => addFile(file));
    if (fileRef.current) fileRef.current.value = '';
  };

  const validUrl = /^https?:\/\/\S+\.\S+/.test(url.trim());

  return (
    <div className="wrap">
      <div className="docs-head">
        <Title>
          <Marked>Documents</Marked>
        </Title>
        <p className="lead">
          Everything an answer can quote from. Add a web page or a file; a worker splits it along its headings and indexes each
          passage for search.
        </p>
      </div>

      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault();
          if (validUrl) void submit(() => addUrl(url.trim()));
          else setMessage({ tone: 'alert', text: 'Enter a full web address, starting with https://' });
        }}
      >
        <label>
          Web page or raw file URL
          <input
            className="field"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            maxLength={2048}
          />
        </label>
        <button className="btn" type="submit" disabled={sending}>
          {sending ? 'Adding…' : 'Add URL'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          hidden
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <button className="btn btn-quiet" type="button" disabled={sending} onClick={() => fileRef.current?.click()}>
          Upload a file
        </button>
      </form>
      <p className="meta" style={{ marginTop: 10 }}>
        Markdown, HTML, PDF or plain text, up to {MAX_MB} MB. Scanned PDFs have no text to read.
      </p>

      <div aria-live="polite">
        {message && (
          <p className="notice" data-tone={message.tone === 'alert' ? 'alert' : undefined} style={{ marginTop: 20 }}>
            {message.text}
          </p>
        )}
      </div>

      <div className="table-wrap docs-list">
        {loadError ? (
          <p className="notice" data-tone="alert">
            <strong>Could not load documents.</strong> {loadError}
          </p>
        ) : docs === null ? (
          <p className="meta">Loading documents…</p>
        ) : docs.length === 0 ? (
          <p className="notice">
            <strong>No documents yet.</strong> Add one above, or run <code>npm run seed</code> for the Node.js docs.
          </p>
        ) : (
          <table>
            <caption className="meta">
              {docs.length} {docs.length === 1 ? 'document' : 'documents'}
              {working ? ', still reading some' : ''}
            </caption>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col" className="hide-sm">
                  Format
                </th>
                <th scope="col" className="num hide-sm">
                  Size
                </th>
                <th scope="col" className="num">
                  Passages
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>
                    {d.sourceType === 'url' ? (
                      <a className="doc-title doc-link" href={d.sourceUri} target="_blank" rel="noreferrer">
                        <span className="hl-line">{d.title}</span>
                      </a>
                    ) : (
                      <span className="doc-title">{d.title}</span>
                    )}
                    <span className="doc-src" title={d.sourceUri}>
                      {d.sourceType === 'url' ? shortUrl(d.sourceUri) : 'Uploaded file'}
                    </span>
                  </td>
                  <td className="hide-sm">{d.format}</td>
                  <td className="num hide-sm">{size(d.byteSize)}</td>
                  <td className="num">{d.status === 'ready' ? d.chunkCount.toLocaleString() : ''}</td>
                  <td>
                    <span className="status" data-status={d.status}>
                      <span className="status-label">{STATUS_LABEL[d.status]}</span>
                    </span>
                    {d.error && <span className="doc-src">{d.error}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
