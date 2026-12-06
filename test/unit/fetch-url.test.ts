import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../../src/errors.ts';
import { isBlockedAddress, parsePublicUrl } from '../../src/fetch-url.ts';

describe('isBlockedAddress', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', 'not-an-ip']) {
    it(`blocks ${ip}`, () => assert.equal(isBlockedAddress(ip), true));
  }
  for (const ip of ['8.8.8.8', '140.82.112.3', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    it(`allows ${ip}`, () => assert.equal(isBlockedAddress(ip), false));
  }
});

describe('parsePublicUrl', () => {
  const rejects = (url: string, pattern: RegExp) =>
    assert.throws(() => parsePublicUrl(url), (err: unknown) => err instanceof HttpError && err.status === 400 && pattern.test(err.message));

  it('accepts public http(s) URLs', () => {
    assert.equal(parsePublicUrl(' https://nodejs.org/api/fs.html ').hostname, 'nodejs.org');
  });
  it('rejects other schemes', () => {
    rejects('file:///etc/passwd', /http or https/);
    rejects('gopher://x.y', /http or https/);
  });
  it('rejects credentials and non-default ports', () => {
    rejects('https://user:pw@x.y/', /credentials/);
    rejects('http://x.y:6379/', /default port/);
  });
  it('rejects literal private IPs, including IPv6 and decimal forms', () => {
    rejects('http://127.0.0.1/', /private/);
    rejects('http://[::1]/', /private/);
    rejects('http://2130706433/', /private/); // 127.0.0.1 as a decimal integer
    rejects('http://0x7f.1/', /private/);
  });
  it('rejects garbage', () => {
    rejects('not a url', /not valid/);
  });
});
