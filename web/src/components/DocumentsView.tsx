"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addFile,
  addUrl,
  ApiError,
  DEMO,
  deleteDocument,
  listDocuments,
  type RagDocument,
} from "@/lib/api";
import { Marked, Title } from "./Title";

const ACCEPT =
  ".md,.markdown,.html,.htm,.pdf,.txt,text/markdown,text/html,application/pdf,text/plain";
const MAX_MB = 20;

const STATUS_LABEL: Record<RagDocument["status"], string> = {
  queued: "Queued",
  processing: "Reading",
  ready: "Ready",
  failed: "Failed",
};

const FORMAT: Record<string, string> = {
  markdown: "Markdown",
  html: "Web page",
  pdf: "PDF",
  text: "Text",
};

/** host › file.md: enough to recognise a source on one line. The host is dropped on phones. */
function SourceLine({ doc }: { doc: RagDocument }) {
  const format = FORMAT[doc.format] ?? doc.format;
  if (doc.sourceType !== "url")
    return <span className="doc-src">Uploaded file · {format}</span>;
  let host = "";
  let file = doc.sourceUri;
  try {
    const u = new URL(doc.sourceUri);
    const parts = u.pathname.split("/").filter(Boolean);
    host = u.host.replace(/^(www|raw)\./, "");
    file = parts.at(-1) ?? "";
    if (!file) [host, file] = ["", u.host];
  } catch {
    /* not a URL: show it whole */
  }
  return (
    <span className="doc-src" title={doc.sourceUri}>
      {host && <span className="doc-host">{host} › </span>}
      {decodeURIComponent(file)} · {format}
    </span>
  );
}

/** Web page titles carry the site name ("RAG - Wikipedia"); the source line already says where it is from. */
function displayTitle(doc: RagDocument): string {
  return doc.format === "html"
    ? doc.title.replace(/\s+[-–—|]\s+[^-–—|]{2,40}$/, "") || doc.title
    : doc.title;
}

const DOCS_KEY = "rag-documents";

function remember(items: RagDocument[]) {
  try {
    sessionStorage.setItem(DOCS_KEY, JSON.stringify(items));
  } catch {
    /* storage blocked or full: the list just loads normally next time */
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
  const [url, setUrl] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{
    tone: "ok" | "alert";
    text: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { items } = await listDocuments();
      setDocs(items);
      remember(items);
      setLoadError(null);
    } catch (err) {
      setLoadError((err as ApiError).message);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    // A return visit shows the last list at once; the fetch then replaces it.
    try {
      const saved = sessionStorage.getItem(DOCS_KEY);
      if (saved)
        queueMicrotask(
          () =>
            alive && setDocs((d) => d ?? (JSON.parse(saved) as RagDocument[])),
        );
    } catch {
      /* storage blocked */
    }
    listDocuments()
      .then(({ items }) => {
        remember(items);
        if (alive) setDocs(items);
      })
      .catch((err: ApiError) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  // Poll only while something is still being read, and not in a background tab.
  const working =
    docs?.some((d) => d.status === "queued" || d.status === "processing") ??
    false;
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 2000);
    return () => clearInterval(id);
  }, [working, refresh]);

  const submit = async (send: () => Promise<RagDocument>) => {
    setSending(true);
    setMessage(null);
    try {
      const doc = await send();
      const already = doc.status === "ready";
      setMessage({
        tone: "ok",
        text: already
          ? `“${doc.title}” is already here and ready.`
          : `Added “${doc.title}”. It will be searchable once it shows Ready.`,
      });
      setUrl("");
      await refresh();
    } catch (err) {
      const e = err as ApiError;
      setMessage({
        tone: "alert",
        text:
          e.status === 401
            ? "This server needs an ingest token to add documents."
            : e.message,
      });
    } finally {
      setSending(false);
    }
  };

  // Two presses: the first arms the button ("Confirm delete"), the second deletes. No browser dialog.
  const onDelete = async (doc: RagDocument) => {
    if (confirming !== doc.id) {
      setConfirming(doc.id);
      return;
    }
    setConfirming(null);
    setDeleting(doc.id);
    setMessage(null);
    try {
      await deleteDocument(doc.id);
      setMessage({
        tone: "ok",
        text: `Deleted “${displayTitle(doc)}” and its passages.`,
      });
      await refresh();
    } catch (err) {
      const e = err as ApiError;
      setMessage({
        tone: "alert",
        text:
          e.status === 401
            ? "This server needs an ingest token to delete documents."
            : e.message,
      });
    } finally {
      setDeleting(null);
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      setMessage({
        tone: "alert",
        text: `“${file.name}” is ${size(file.size)}. The limit is ${MAX_MB} MB.`,
      });
    } else void submit(() => addFile(file));
    if (fileRef.current) fileRef.current.value = "";
  };

  const validUrl = /^https?:\/\/\S+\.\S+/.test(url.trim());

  return (
    <div className="wrap">
      <div className="docs-head">
        <Title>
          <Marked>Documents</Marked>
        </Title>
        <p className="lead">
          Everything an answer can quote from. Add a web page or a file; a
          worker splits it along its headings and indexes each passage for
          search.
        </p>
        {/* Always rendered so nothing shifts when the list arrives; hidden until there is something to count. */}
        <dl className="head-figures" data-empty={!docs?.length}>
          <div>
            <dt>documents ready</dt>
            <dd>
              {(docs ?? [])
                .filter((d) => d.status === "ready")
                .length.toLocaleString("en-US")}
            </dd>
          </div>
          <div>
            <dt>passages to search</dt>
            <dd>
              {(docs ?? [])
                .reduce(
                  (n, d) => n + (d.status === "ready" ? d.chunkCount : 0),
                  0,
                )
                .toLocaleString("en-US")}
            </dd>
          </div>
        </dl>
      </div>

      {DEMO ? (
        <p className="notice demo-note">
          <strong>Adding documents is off in this recorded walkthrough.</strong>{" "}
          These are the 13 documents the answers were recorded against. Run RAG
          Engine locally to add your own web pages, Markdown, HTML, PDF or text
          files.
        </p>
      ) : (
        <>
          <form
            className="add"
            onSubmit={(e) => {
              e.preventDefault();
              if (validUrl) void submit(() => addUrl(url.trim()));
              else
                setMessage({
                  tone: "alert",
                  text: "Enter a full web address, starting with https://",
                });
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
              {sending ? "Adding…" : "Add URL"}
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
            <button
              className="btn btn-quiet"
              type="button"
              disabled={sending}
              onClick={() => fileRef.current?.click()}
            >
              Upload a file
            </button>
          </form>
          <p className="meta" style={{ marginTop: 10 }}>
            Markdown, HTML, PDF or plain text, up to {MAX_MB} MB. Scanned PDFs
            have no text to read.
          </p>
        </>
      )}

      <div aria-live="polite">
        {message && (
          <p
            className="notice"
            data-tone={message.tone === "alert" ? "alert" : undefined}
            style={{ marginTop: 20 }}
          >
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
            <strong>No documents yet.</strong> Add one above, or run{" "}
            <code>npm run seed</code> for the Node.js docs.
          </p>
        ) : (
          <table>
            <caption className="meta">
              {docs.length} {docs.length === 1 ? "document" : "documents"}
              {working ? ", still reading some" : ""}
            </caption>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col" className="num hide-sm">
                  Size
                </th>
                <th scope="col" className="num">
                  Passages
                </th>
                <th scope="col" className="hide-sm">
                  Status
                </th>
                {!DEMO && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>
                    {d.sourceType === "url" ? (
                      <a
                        className="doc-title doc-link"
                        href={d.sourceUri}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <span className="hl-line">{displayTitle(d)}</span>
                      </a>
                    ) : (
                      <span className="doc-title">{displayTitle(d)}</span>
                    )}
                    <SourceLine doc={d} />
                    {/* On phones the status sits under the title instead of in a column of its own. */}
                    <span className="status status-sm" data-status={d.status}>
                      {STATUS_LABEL[d.status]}
                    </span>
                    {d.error && (
                      <span className="doc-src show-sm">{d.error}</span>
                    )}
                  </td>
                  <td className="num hide-sm">{size(d.byteSize)}</td>
                  <td className="num">
                    {d.status === "ready" ? d.chunkCount.toLocaleString() : ""}
                  </td>
                  <td className="hide-sm">
                    <span className="status" data-status={d.status}>
                      <span className="status-label">
                        {STATUS_LABEL[d.status]}
                      </span>
                    </span>
                    {d.error && <span className="doc-src">{d.error}</span>}
                  </td>
                  {!DEMO && (
                    <td className="doc-actions">
                      <button
                        type="button"
                        className="del"
                        data-armed={confirming === d.id}
                        disabled={
                          deleting === d.id || d.status === "processing"
                        }
                        onClick={() => void onDelete(d)}
                        onBlur={() =>
                          confirming === d.id && setConfirming(null)
                        }
                        aria-label={
                          confirming === d.id
                            ? `Confirm deleting ${displayTitle(d)}`
                            : `Delete ${displayTitle(d)}`
                        }
                      >
                        {deleting === d.id
                          ? "Deleting…"
                          : confirming === d.id
                            ? "Confirm delete"
                            : "Delete"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
