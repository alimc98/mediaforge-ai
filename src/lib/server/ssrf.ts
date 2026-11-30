import { Buffer } from 'node:buffer';
import { lookup } from 'node:dns/promises';
import {
  request as httpRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
} from 'node:http';
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from 'node:https';
import { isIP } from 'node:net';
import { AppError } from '@/lib/server/errors';
import type { FetchImplementation } from '@/lib/providers/types';

const UNSAFE_URL_USER_MESSAGE =
  'This provider URL is not allowed. Use a public HTTPS API endpoint.';

function unsafeUrl(message: string): AppError {
  return new AppError('unsafe_provider_url', message, 400, UNSAFE_URL_USER_MESSAGE, false);
}

function localProvidersEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.MEDIAFORGE_ALLOW_LOCAL_PROVIDERS === '1';
}

export function normalizeCustomBaseUrl(raw: string, env: NodeJS.ProcessEnv = process.env): string {
  if (/\s/.test(raw) || raw.includes('?') || raw.includes('#')) {
    throw unsafeUrl('Provider Base URL must not contain whitespace, query strings, or fragments.');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw unsafeUrl('Provider Base URL is malformed.');
  }

  if (!url.hostname) {
    throw unsafeUrl('Provider Base URL must include a hostname.');
  }

  const authority = raw.slice(raw.indexOf('://') + 3).split(/[/?#]/, 1)[0];
  if (url.username || url.password || authority?.includes('@')) {
    throw unsafeUrl('Provider Base URL must not include credentials.');
  }

  const isHttps = url.protocol === 'https:';
  const isLocalHttp = url.protocol === 'http:' && localProvidersEnabled(env);
  if (!isHttps && !isLocalHttp) {
    throw unsafeUrl('Provider Base URL must use HTTPS.');
  }

  let pathname = url.pathname.replace(/\/+$/, '');
  while (pathname.endsWith('/v1/v1')) pathname = pathname.slice(0, -3);
  if (!pathname.endsWith('/v1')) pathname = `${pathname}/v1`;
  return `${url.origin}${pathname}`;
}

export function appendProviderPath(baseUrl: string, path: string): string {
  const url = new URL(baseUrl);
  let pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname.endsWith('/v1')) pathname = `${pathname}/v1`;
  const endpointPath = path.replace(/^\/+/, '');
  return `${url.origin}${pathname}/${endpointPath}`;
}

const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xa83f8110, 32],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
];

function parseIPv4(address: string): number | null {
  if (isIP(address) !== 4) return null;
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return null;
  }
  return octets.reduce((value, octet) => value * 256 + octet, 0);
}

function isPublicIPv4(value: number): boolean {
  return !BLOCKED_IPV4_CIDRS.some(([network, prefix]) => {
    const blockSize = 2 ** (32 - prefix);
    return Math.floor(value / blockSize) === Math.floor(network / blockSize);
  });
}

function parseIPv6Words(parts: string[]): number[] | null {
  const words: number[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part === undefined) return null;
    if (part.includes('.')) {
      if (index !== parts.length - 1) return null;
      const ipv4 = parseIPv4(part);
      if (ipv4 === null) return null;
      words.push(Math.floor(ipv4 / 65536), ipv4 % 65536);
    } else {
      if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
      words.push(Number.parseInt(part, 16));
    }
  }
  return words;
}

function parseIPv6(address: string): number[] | null {
  if (isIP(address) !== 6 || address.includes('%')) return null;
  const compressionIndex = address.indexOf('::');
  if (compressionIndex === -1) {
    const words = parseIPv6Words(address.split(':'));
    return words?.length === 8 ? words : null;
  }
  if (address.indexOf('::', compressionIndex + 2) !== -1) return null;

  const head = address.slice(0, compressionIndex);
  const tail = address.slice(compressionIndex + 2);
  const headWords = head ? parseIPv6Words(head.split(':')) : [];
  const tailWords = tail ? parseIPv6Words(tail.split(':')) : [];
  if (!headWords || !tailWords) return null;
  const missingWords = 8 - headWords.length - tailWords.length;
  if (missingWords < 1) return null;
  return [...headWords, ...Array<number>(missingWords).fill(0), ...tailWords];
}

function embeddedIPv4(words: number[]): number | null {
  if (words.length === 8 && words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    const high = words[6];
    const low = words[7];
    if (high !== undefined && low !== undefined) return high * 65536 + low;
  }
  return null;
}

function isBlockedIPv6(words: number[]): boolean {
  const first = words[0] ?? 0;
  const second = words[1] ?? 0;

  // 2001::/23 is the IETF protocol assignment block. Blocking the whole
  // special-purpose block also covers TEREDO, benchmarking, ORCHID, and
  // Drone Remote ID instead of leaving unlisted assignments reachable.
  if (first === 0x2001 && second < 0x0200) return true;
  if (first === 0x2001 && second === 0x0db8) return true; // 2001:db8::/32
  if (first === 0x2002) return true; // 2002::/16 (deprecated 6to4)
  if (first === 0x3ffe) return true; // retired 6bone allocation
  if (first === 0x3fff && second < 0x1000) return true; // 3fff::/20
  if (first === 0x5f00) return true; // 5f00::/16 (SRv6 SIDs)
  return false;
}

export function isPublicIpAddress(address: string): boolean {
  const ipv4 = parseIPv4(address);
  if (ipv4 !== null) return isPublicIPv4(ipv4);

  const ipv6 = parseIPv6(address);
  if (!ipv6) return false;
  const mappedIPv4 = embeddedIPv4(ipv6);
  if (mappedIPv4 !== null) return isPublicIPv4(mappedIPv4);

  const first = ipv6[0];
  if (first === undefined || first < 0x2000 || first > 0x3fff) return false;
  return !isBlockedIPv6(ipv6);
}

export function isLoopbackIpAddress(address: string): boolean {
  const ipv4 = parseIPv4(address);
  if (ipv4 !== null) return Math.floor(ipv4 / 2 ** 24) === 127;

  const ipv6 = parseIPv6(address);
  if (!ipv6) return false;
  if (ipv6.every((word, index) => word === (index === 7 ? 1 : 0))) return true;
  const mappedIPv4 = embeddedIPv4(ipv6);
  return mappedIPv4 !== null && Math.floor(mappedIPv4 / 2 ** 24) === 127;
}

export async function resolveSafeAddresses(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const answers = await lookup(hostname, { all: true, verbatim: true }).catch(() => {
    throw unsafeUrl('Provider hostname could not be resolved.');
  });

  if (!Array.isArray(answers) || answers.length === 0) {
    throw unsafeUrl('Provider hostname did not resolve to any addresses.');
  }
  if (answers.some((answer) => typeof answer.address !== 'string')) {
    throw unsafeUrl('Provider hostname returned an invalid address.');
  }

  const addresses = answers.map((answer) => answer.address);
  const allPublic = addresses.every(isPublicIpAddress);
  const allLoopback = addresses.every(isLoopbackIpAddress);
  if (allPublic || (localProvidersEnabled(env) && allLoopback)) return addresses;

  throw unsafeUrl('Provider hostname must resolve exclusively to allowed addresses.');
}

export async function validateCustomBaseUrl(
  raw: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const normalized = normalizeCustomBaseUrl(raw, env);
  const url = new URL(normalized);
  const hostname =
    url.hostname.startsWith('[') && url.hostname.endsWith(']')
      ? url.hostname.slice(1, -1)
      : url.hostname;
  const addresses = await resolveSafeAddresses(hostname, env);

  if (url.protocol === 'http:' && !addresses.every(isLoopbackIpAddress)) {
    throw unsafeUrl('HTTP provider URLs are allowed only for loopback development.');
  }
  return normalized;
}

function parseFetchUrl(input: string | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : '';
  if (!raw || /\s/.test(raw) || raw.includes('#')) {
    throw unsafeUrl('Provider request URL must not contain whitespace or fragments.');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw unsafeUrl('Provider request URL is malformed.');
  }

  if (!url.hostname) {
    throw unsafeUrl('Provider request URL must include a hostname.');
  }

  const schemeIndex = raw.indexOf('://');
  const authority = schemeIndex === -1 ? '' : raw.slice(schemeIndex + 3).split(/[/?#]/, 1)[0];
  if (url.username || url.password || authority?.includes('@')) {
    throw unsafeUrl('Provider request URL must not include credentials.');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw unsafeUrl('Provider request URL must use HTTPS or loopback HTTP.');
  }
  return url;
}

function urlHostname(url: URL): string {
  return url.hostname.startsWith('[') && url.hostname.endsWith(']')
    ? url.hostname.slice(1, -1)
    : url.hostname;
}

function normalizeRequestBody(body: RequestInit['body']): string | Buffer | null {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string' || Buffer.isBuffer(body)) return body;
  if (body instanceof URLSearchParams) return body.toString();
  throw new AppError('invalid_request', 'Unsupported provider request body type.', 400);
}

function buildRequestHeaders(init: RequestInit | undefined, url: URL): Record<string, string> {
  let headers: Headers;
  try {
    headers = new Headers(init?.headers);
  } catch {
    throw new AppError('invalid_request', 'Provider request headers are invalid.', 400);
  }
  headers.set('host', url.host);

  const result: Record<string, string> = {};
  headers.forEach((value, name) => {
    result[name] = value;
  });
  return result;
}

function buildResponseHeaders(headers: IncomingHttpHeaders): Headers {
  const result = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) result.append(name, item);
    } else if (typeof value === 'string') {
      result.append(name, value);
    }
  }
  return result;
}

function mediaTooLarge(maxBytes: number): AppError {
  return new AppError(
    'media_too_large',
    `Provider response exceeded ${maxBytes} bytes.`,
    502,
    'The AI provider returned a file that is too large. Try again or choose another model.',
    false,
  );
}

function providerRedirectBlocked(): AppError {
  return new AppError(
    'provider_redirect_blocked',
    'Provider redirects are not allowed.',
    502,
    'The AI provider attempted to redirect the request, which is not allowed.',
    false,
  );
}

function isAbortFailure(error: unknown, signal: AbortSignal | null | undefined): boolean {
  if (signal?.aborted) return true;
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

async function resolveSafeAddressesForFetch(
  hostname: string,
  signal: AbortSignal | null | undefined,
): Promise<string[]> {
  if (!signal) return resolveSafeAddresses(hostname);
  if (signal.aborted) throw AppError.timeout('Provider request was aborted.');

  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(AppError.timeout('Provider request was aborted.'));
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    return await Promise.race([resolveSafeAddresses(hostname), aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function performPinnedRequest(
  url: URL,
  options: HttpsRequestOptions,
  body: string | Buffer | null,
  maxBytes: number | undefined,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    let request: ClientRequest | undefined;
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const succeed = (response: Response) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const failTransport = (error: unknown) => {
      if (settled) return;
      fail(
        isAbortFailure(error, signal)
          ? AppError.timeout('Provider request was aborted.')
          : AppError.network('Provider request failed.'),
      );
      request?.destroy();
    };
    const onAbort = () => {
      if (settled) return;
      fail(AppError.timeout('Provider request was aborted.'));
      request?.destroy();
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
      request = transport(url.toString(), options, (response) => {
        response.on('error', failTransport);
        const status = response.statusCode;
        if (typeof status !== 'number') {
          failTransport(new Error('Provider response did not include a status code.'));
          response.destroy();
          return;
        }
        if (status >= 300 && status < 400) {
          fail(providerRedirectBlocked());
          response.destroy();
          return;
        }

        const discardBody =
          status === 204 || status === 205 || options.method?.toUpperCase() === 'HEAD';
        const chunks: Buffer[] = [];
        let received = 0;
        response.on('data', (chunk: Buffer | string) => {
          if (discardBody) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          received += buffer.length;
          if (maxBytes !== undefined && received > maxBytes) {
            fail(mediaTooLarge(maxBytes));
            response.destroy();
            request?.destroy();
            return;
          }
          chunks.push(buffer);
        });
        response.on('aborted', () =>
          failTransport(new Error('Provider response was interrupted.')),
        );
        response.on('end', () => {
          if (settled) return;
          try {
            const responseBody = discardBody ? null : Buffer.concat(chunks);
            succeed(
              new Response(responseBody, {
                status,
                statusText: response.statusMessage ?? '',
                headers: buildResponseHeaders(response.headers),
              }),
            );
          } catch (error) {
            failTransport(error);
          }
        });
      });
      request.on('error', failTransport);

      if (signal?.aborted) {
        onAbort();
        return;
      }
      if (body !== null) request.write(body);
      request.end();
    } catch (error) {
      failTransport(error);
    }
  });
}

export const ssrfSafeFetch: FetchImplementation = async (input, init) => {
  const url = parseFetchUrl(input);
  const body = normalizeRequestBody(init?.body);
  const signal = init?.signal;
  if (signal?.aborted) throw AppError.timeout('Provider request was aborted.');
  if (url.protocol === 'http:' && !localProvidersEnabled(process.env)) {
    throw unsafeUrl('HTTP provider URLs are allowed only in local development mode.');
  }

  const hostname = urlHostname(url);
  const addresses = await resolveSafeAddressesForFetch(hostname, signal);
  if (signal?.aborted) throw AppError.timeout('Provider request was aborted.');
  const pinnedAddress = addresses[0];
  if (!pinnedAddress) {
    throw unsafeUrl('Provider hostname did not resolve to any addresses.');
  }
  if (url.protocol === 'http:' && !addresses.every(isLoopbackIpAddress)) {
    throw unsafeUrl('HTTP provider URLs are allowed only for loopback development.');
  }

  const options: HttpsRequestOptions = {
    method: init?.method ?? 'GET',
    hostname: pinnedAddress,
    port: url.port || undefined,
    path: `${url.pathname}${url.search}`,
    headers: buildRequestHeaders(init, url),
    signal: signal ?? undefined,
    agent: false,
  };
  if (url.protocol === 'https:' && isIP(hostname) === 0) options.servername = hostname;

  return performPinnedRequest(url, options, body, init?.maxBytes);
};
