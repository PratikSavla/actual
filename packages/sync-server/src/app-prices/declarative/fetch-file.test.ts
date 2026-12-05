import { MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Ssrf from '#util/ssrf';

import { createFetchFile } from './fetch-file';

// Skip DNS in tests: only literal addresses are checked
vi.mock('#util/ssrf', async importOriginal => {
  const actual = await importOriginal<typeof Ssrf>();
  return {
    ...actual,
    assertUrlAllowed: async (url: string) => {
      const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
      if (actual.isBlockedIp(host)) {
        throw new Error(`Blocked request to private/local IP: ${host}`);
      }
    },
  };
});

describe('downloading source files', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
  });
  afterEach(async () => {
    await agent.close();
  });

  it('follows a redirect on the same site with the headers', async () => {
    const site = agent.get('https://prices.example.com');
    site
      .intercept({ path: '/a.csv', headers: { authorization: 'Bearer k' } })
      .reply(302, '', { headers: { location: '/b.csv' } });
    site
      .intercept({ path: '/b.csv', headers: { authorization: 'Bearer k' } })
      .reply(200, 'Date,Close\n');
    const fetchFile = createFetchFile(agent);
    await expect(
      fetchFile(
        'https://prices.example.com/a.csv',
        { Authorization: 'Bearer k' },
        'none',
      ),
    ).resolves.toEqual({ status: 'ok', text: 'Date,Close\n' });
  });

  it('refuses a redirect to a private address', async () => {
    agent
      .get('https://prices.example.com')
      .intercept({ path: '/a.csv' })
      .reply(302, '', {
        headers: { location: 'http://169.254.169.254/latest/meta-data' },
      });
    const fetchFile = createFetchFile(agent);
    await expect(
      fetchFile('https://prices.example.com/a.csv', {}, 'none'),
    ).rejects.toThrow('private/local IP');
  });

  it("doesn't send the API key to another site", async () => {
    agent
      .get('https://prices.example.com')
      .intercept({ path: '/a.csv' })
      .reply(302, '', {
        headers: { location: 'https://cdn.example.net/a.csv' },
      });
    const seen: Array<Record<string, string>> = [];
    agent
      .get('https://cdn.example.net')
      .intercept({ path: '/a.csv' })
      .reply(200, opts => {
        seen.push(opts.headers as Record<string, string>);
        return 'Date,Close\n';
      });
    const fetchFile = createFetchFile(agent);
    await fetchFile(
      'https://prices.example.com/a.csv',
      { Authorization: 'Bearer k' },
      'none',
    );
    expect(JSON.stringify(seen).toLowerCase()).not.toContain('bearer');
  });

  it('reports a missing file and refuses oversized ones', async () => {
    const site = agent.get('https://prices.example.com');
    site.intercept({ path: '/gone.csv' }).reply(404, 'nope');
    site
      .intercept({ path: '/big.csv' })
      .reply(200, Buffer.alloc(26 * 1024 * 1024));
    const fetchFile = createFetchFile(agent);
    await expect(
      fetchFile('https://prices.example.com/gone.csv', {}, 'none'),
    ).resolves.toEqual({ status: 'not-found' });
    await expect(
      fetchFile('https://prices.example.com/big.csv', {}, 'none'),
    ).rejects.toThrow('larger than 25 MB');
  });
});
