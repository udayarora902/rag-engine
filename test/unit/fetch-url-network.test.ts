import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { MockAgent } from 'undici';
import { HttpError } from '../../src/errors.ts';
import { fetchUrl, safeLookup } from '../../src/fetch-url.ts';

const mock = new MockAgent();
mock.disableNetConnect();
const site = mock.get('https://docs.example.com');
after(() => mock.close());

const fails = (status: number, pattern: RegExp) => (err: unknown) =>
  err instanceof HttpError && err.status === status && pattern.test(err.message);

describe('fetchUrl', () => {
  it('returns the body and final URL after a public redirect', async () => {
    site.intercept({ path: '/old' }).reply(301, '', { headers: { location: '/new' } });
    site.intercept({ path: '/new' }).reply(200, '# Hi', { headers: { 'content-type': 'text/markdown' } });
    const res = await fetchUrl('https://docs.example.com/old', { maxBytes: 1000, dispatcher: mock });
    assert.equal(res.url, 'https://docs.example.com/new');
    assert.equal(new TextDecoder().decode(res.body), '# Hi');
  });

  it('refuses a redirect to a private address', async () => {
    for (const target of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://[::1]/', 'http://10.0.0.5/']) {
      site.intercept({ path: '/hop' }).reply(302, '', { headers: { location: target } });
      await assert.rejects(fetchUrl('https://docs.example.com/hop', { maxBytes: 1000, dispatcher: mock }), fails(400, /private/), target);
    }
  });

  it('refuses a redirect to another scheme', async () => {
    site.intercept({ path: '/file' }).reply(302, '', { headers: { location: 'file:///etc/passwd' } });
    await assert.rejects(fetchUrl('https://docs.example.com/file', { maxBytes: 1000, dispatcher: mock }), fails(400, /http or https/));
  });

  it('stops after five redirects', async () => {
    site.intercept({ path: '/loop' }).reply(302, '', { headers: { location: '/loop' } }).times(6);
    await assert.rejects(fetchUrl('https://docs.example.com/loop', { maxBytes: 1000, dispatcher: mock }), fails(502, /redirects/));
  });

  it('enforces the size limit even without a content-length header', async () => {
    site.intercept({ path: '/big' }).reply(200, () => 'x'.repeat(5000));
    await assert.rejects(fetchUrl('https://docs.example.com/big', { maxBytes: 1000, dispatcher: mock }), fails(413, /larger/));
  });

  it('rejects a declared size over the limit before reading', async () => {
    site.intercept({ path: '/declared' }).reply(200, 'small', { headers: { 'content-length': '999999' } });
    await assert.rejects(fetchUrl('https://docs.example.com/declared', { maxBytes: 1000, dispatcher: mock }), fails(413, /larger/));
  });

  it('maps upstream errors to 502', async () => {
    site.intercept({ path: '/gone' }).reply(404, 'nope');
    await assert.rejects(fetchUrl('https://docs.example.com/gone', { maxBytes: 1000, dispatcher: mock }), fails(502, /HTTP 404/));
  });
});

describe('safeLookup', () => {
  it('refuses hostnames that resolve to loopback', async () => {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => safeLookup('localhost', {}, (e) => resolve(e)));
    assert.equal(err?.code, 'EBLOCKED');
  });
});
