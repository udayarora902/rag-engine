import { basename } from 'node:path';
import { config } from '../config.ts';
import { createDocument } from '../documents.ts';
import { HttpError } from '../errors.ts';
import { fetchUrl } from '../fetch-url.ts';
import { detectFormat } from './parse/index.ts';

/** Shared by the API and the CLI so both paths validate input the same way. */
export async function ingestBytes(body: Uint8Array, name: string, contentType = '') {
  const format = detectFormat(body, name, contentType);
  if (!format) throw new HttpError(415, 'unsupported file type: send Markdown, HTML, PDF or plain text');
  const title = basename(name).slice(0, 200) || 'untitled';
  return createDocument({ title, sourceType: 'upload', sourceUri: title, format, body });
}

export async function ingestUrl(raw: string) {
  const fetched = await fetchUrl(raw, { maxBytes: config.maxUploadBytes });
  const format = detectFormat(fetched.body, new URL(fetched.url).pathname, fetched.contentType);
  if (!format) throw new HttpError(415, `unsupported content type: ${fetched.contentType || 'unknown'}`);
  return createDocument({ title: fetched.url, sourceType: 'url', sourceUri: fetched.url, format, body: fetched.body });
}
