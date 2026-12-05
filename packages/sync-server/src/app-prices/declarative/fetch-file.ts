// Downloads and unpacks one source file, guarding against requests to the
// local network (SSRF), huge downloads and zip bombs.
import { gunzipSync } from 'zlib';

import { unzipSync } from 'fflate';
import { fetch } from 'undici';
import type { Dispatcher } from 'undici';

import { assertUrlAllowed } from '#util/ssrf';

import { PriceSourceError } from './errors';

export type FetchedFile =
  | { status: 'ok'; text: string }
  | { status: 'not-found' };

export type FetchFile = (
  url: string,
  headers: Record<string, string>,
  compression: 'none' | 'zip' | 'gzip',
) => Promise<FetchedFile>;

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
// Some archives refuse requests without a browser-like user agent
const USER_AGENT = 'Mozilla/5.0';

async function readLimited(
  body: AsyncIterable<Uint8Array> | null,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_DOWNLOAD_BYTES) {
      throw new PriceSourceError(
        'fetch',
        `The file is larger than ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB`,
      );
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function unzipFirstFile(bytes: Uint8Array): Uint8Array {
  let chosen: string | null = null;
  const files = unzipSync(bytes, {
    filter: file => {
      if (chosen !== null || file.name.endsWith('/')) {
        return false;
      }
      if (file.originalSize > MAX_UNPACKED_BYTES) {
        throw new PriceSourceError(
          'decompress',
          'The zipped file is too large',
        );
      }
      chosen = file.name;
      return true;
    },
  });
  if (chosen === null || !files[chosen]) {
    throw new PriceSourceError('decompress', 'The zip archive is empty');
  }
  return files[chosen];
}

/** Turn downloaded bytes into text, unpacking them first if needed. */
export function unpack(
  bytes: Uint8Array,
  compression: 'none' | 'zip' | 'gzip',
): string {
  let unpacked: Uint8Array;
  try {
    if (compression === 'zip') {
      unpacked = unzipFirstFile(bytes);
    } else if (compression === 'gzip') {
      unpacked = gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED_BYTES });
    } else {
      unpacked = bytes;
    }
  } catch (error) {
    if (error instanceof PriceSourceError) {
      throw error;
    }
    throw new PriceSourceError(
      'decompress',
      `Couldn't unpack the ${compression} file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  // Drop a UTF-8 byte order mark
  return new TextDecoder().decode(unpacked).replace(/^﻿/, '');
}

async function request(
  url: string,
  headers: Record<string, string>,
  dispatcher: Dispatcher,
  signal: AbortSignal,
) {
  await assertUrlAllowed(url).catch((error: unknown) => {
    throw new PriceSourceError(
      'fetch',
      error instanceof Error ? error.message : 'The URL is not allowed',
    );
  });
  try {
    return await fetch(url, {
      dispatcher,
      headers: { 'User-Agent': USER_AGENT, ...headers },
      redirect: 'manual',
      signal,
    });
  } catch (error) {
    throw new PriceSourceError(
      'fetch',
      `The request failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * GET a URL, following redirects one at a time so every hop is checked
 * against the SSRF rules, and dropping the source's own headers (which may
 * hold an API key) when a redirect leaves the original site.
 */
async function download(
  url: string,
  headers: Record<string, string>,
  dispatcher: Dispatcher,
) {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const origin = new URL(url).origin;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const sameSite = new URL(current).origin === origin;
    const response = await request(
      current,
      sameSite ? headers : {},
      dispatcher,
      signal,
    );
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) {
      return response;
    }
    await response.body?.cancel();
    current = new URL(location, current).href;
  }
  throw new PriceSourceError('fetch', 'The server redirected too many times');
}

export function createFetchFile(dispatcher: Dispatcher): FetchFile {
  return async (url, headers, compression) => {
    const response = await download(url, headers, dispatcher);
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return { status: 'not-found' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new PriceSourceError(
        'fetch',
        `The server answered ${response.status} ${response.statusText}`,
        response.status,
      );
    }
    const bytes = await readLimited(response.body);
    return { status: 'ok', text: unpack(bytes, compression) };
  };
}
