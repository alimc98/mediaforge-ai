import { EventEmitter } from 'node:events';
import type {
  ClientRequest,
  IncomingHttpHeaders,
  IncomingMessage,
  RequestOptions,
} from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ssrfSafeFetch } from '@/lib/server/ssrf';

const { dnsLookup, httpsRequest, httpRequest } = vi.hoisted(() => ({
  dnsLookup: vi.fn(),
  httpsRequest: vi.fn(),
  httpRequest: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({
  lookup: dnsLookup,
  default: { lookup: dnsLookup },
}));
vi.mock('node:https', () => ({
  request: httpsRequest,
  default: { request: httpsRequest },
}));
vi.mock('node:http', () => ({
  request: httpRequest,
  default: { request: httpRequest },
}));

type FakeRequest = EventEmitter & {
  write: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
};

interface ResponseFixture {
  status?: number;
  statusText?: string;
  headers?: IncomingHttpHeaders;
  chunks?: Array<Buffer | string>;
  streamError?: Error;
  holdOpen?: boolean;
}

function createRequest(): FakeRequest {
  const request = new EventEmitter() as FakeRequest;
  request.write = vi.fn();
  request.end = vi.fn();
  request.destroy = vi.fn(() => request);
  return request;
}

function installResponse(mock: typeof httpsRequest, fixture: ResponseFixture = {}): FakeRequest[] {
  const requests: FakeRequest[] = [];
  const {
    status = 200,
    statusText = 'OK',
    headers = { 'content-type': 'application/json' },
    chunks = [Buffer.from('{"data":[]}')],
    streamError,
    holdOpen = false,
  } = fixture;

  mock.mockImplementation(
    (
      _url: string | URL,
      _options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      const request = createRequest();
      const response = new EventEmitter() as IncomingMessage;
      response.statusCode = status;
      response.statusMessage = statusText;
      response.headers = headers;
      response.destroy = vi.fn(() => response);
      requests.push(request);

      queueMicrotask(() => {
        callback(response);
        if (holdOpen) return;
        if (streamError) {
          response.emit('error', streamError);
          return;
        }
        for (const chunk of chunks) response.emit('data', chunk);
        response.emit('end');
      });

      return request as unknown as ClientRequest;
    },
  );

  return requests;
}

function installRequestError(mock: typeof httpsRequest, error: Error): void {
  mock.mockImplementation(() => {
    const request = createRequest();
    queueMicrotask(() => request.emit('error', error));
    return request as unknown as ClientRequest;
  });
}

let httpsRequests: FakeRequest[];

beforeEach(() => {
  dnsLookup.mockReset();
  httpsRequest.mockReset();
  httpRequest.mockReset();
  dnsLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  httpsRequests = installResponse(httpsRequest);
  vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('DNS-pinned safe fetch', () => {
  it('pins the connection to the validated address while preserving Host and SNI', async () => {
    dnsLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '1.1.1.1', family: 4 },
    ]);
    const response = await ssrfSafeFetch('https://api.example.com/v1/models', {
      headers: { host: 'attacker.example', authorization: 'Bearer secret' },
    });

    expect(await response.json()).toEqual({ data: [] });
    expect(dnsLookup).toHaveBeenCalledWith('api.example.com', { all: true, verbatim: true });
    expect(httpRequest).not.toHaveBeenCalled();

    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options).toMatchObject({
      hostname: '93.184.216.34',
      servername: 'api.example.com',
      path: '/v1/models',
      method: 'GET',
    });
    const headers = new Headers(options.headers as HeadersInit);
    expect(headers.get('host')).toBe('api.example.com');
    expect(headers.get('authorization')).toBe('Bearer secret');
  });

  it('re-resolves DNS on every call and pins each call to its new first answer', async () => {
    dnsLookup
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
      .mockResolvedValueOnce([{ address: '1.1.1.1', family: 4 }]);

    await (await ssrfSafeFetch('https://api.example.com/v1/models')).text();
    await (await ssrfSafeFetch('https://api.example.com/v1/models')).text();

    expect(dnsLookup).toHaveBeenCalledTimes(2);
    expect((httpsRequest.mock.calls[0]?.[1] as RequestOptions).hostname).toBe('93.184.216.34');
    expect((httpsRequest.mock.calls[1]?.[1] as RequestOptions).hostname).toBe('1.1.1.1');
  });

  it('stops buffering and rejects when a body exceeds maxBytes', async () => {
    dnsLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const requests = installResponse(httpsRequest, {
      chunks: [Buffer.alloc(8), Buffer.alloc(8)],
    });

    await expect(
      ssrfSafeFetch('https://api.example.com/v1/images/x.png', { maxBytes: 10 }),
    ).rejects.toMatchObject({ code: 'media_too_large' });
    expect(requests[0]?.destroy).toHaveBeenCalled();
  });

  it.each([
    ['private', [{ address: '10.0.0.1', family: 4 }]],
    [
      'mixed public/private',
      [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ],
    ],
    ['special-purpose IPv6', [{ address: '2001:db8::1', family: 6 }]],
  ])('rejects a %s DNS answer set before any HTTP request', async (_label, answers) => {
    dnsLookup.mockResolvedValue(answers);

    await expect(ssrfSafeFetch('https://api.example.com/v1/models')).rejects.toMatchObject({
      name: 'AppError',
      code: 'unsafe_provider_url',
    });
    expect(httpsRequest).not.toHaveBeenCalled();
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('preserves fail-closed loopback HTTPS policy without the local flag', async () => {
    dnsLookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

    await expect(ssrfSafeFetch('https://localhost/v1/models')).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
    expect(httpsRequest).not.toHaveBeenCalled();
  });

  it('uses http.request only for an all-loopback answer set in exact local mode', async () => {
    vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', '1');
    dnsLookup.mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
      { address: '::1', family: 6 },
    ]);
    const httpRequests = installResponse(httpRequest);

    const response = await ssrfSafeFetch('http://localhost:8080/v1/models?local=1');

    expect(await response.json()).toEqual({ data: [] });
    expect(httpsRequest).not.toHaveBeenCalled();
    const options = httpRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options).toMatchObject({
      hostname: '127.0.0.1',
      path: '/v1/models?local=1',
      method: 'GET',
    });
    expect(options).not.toHaveProperty('servername');
    expect(new Headers(options.headers as HeadersInit).get('host')).toBe('localhost:8080');
    expect(httpRequests[0]?.end).toHaveBeenCalledOnce();
  });

  it.each(['', 'true', '01', ' 1'])(
    'rejects loopback HTTP when the local flag is not exactly 1 (%j)',
    async (flag) => {
      vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', flag);
      dnsLookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

      await expect(ssrfSafeFetch('http://localhost:8080/v1/models')).rejects.toMatchObject({
        code: 'unsafe_provider_url',
      });
      expect(httpRequest).not.toHaveBeenCalled();
      expect(httpsRequest).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['public', [{ address: '8.8.8.8', family: 4 }]],
    ['private', [{ address: '192.168.1.10', family: 4 }]],
    [
      'mixed loopback/private',
      [
        { address: '127.0.0.1', family: 4 },
        { address: '192.168.1.10', family: 4 },
      ],
    ],
  ])(
    'always rejects HTTP with a %s DNS answer set, even in local mode',
    async (_label, answers) => {
      vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', '1');
      dnsLookup.mockResolvedValue(answers);

      await expect(ssrfSafeFetch('http://api.example.com/v1/models')).rejects.toMatchObject({
        code: 'unsafe_provider_url',
      });
      expect(httpRequest).not.toHaveBeenCalled();
      expect(httpsRequest).not.toHaveBeenCalled();
    },
  );

  it('accepts a URL input with a signed query and preserves authority, port, and path', async () => {
    const input = new URL(
      'https://api.example.com:8443/media/image.png?signature=abc%2Fdef&expires=1234567890',
    );

    await (await ssrfSafeFetch(input)).text();

    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options).toMatchObject({
      hostname: '93.184.216.34',
      servername: 'api.example.com',
      port: '8443',
      path: '/media/image.png?signature=abc%2Fdef&expires=1234567890',
    });
    expect(new Headers(options.headers as HeadersInit).get('host')).toBe('api.example.com:8443');
  });

  it.each([
    ['https://93.184.216.34/v1/models', '93.184.216.34', '93.184.216.34'],
    ['https://[2606:4700:4700::1111]/v1/models', '2606:4700:4700::1111', '[2606:4700:4700::1111]'],
  ])('does not invent TLS SNI for IP literal %s', async (input, address, host) => {
    dnsLookup.mockResolvedValue([{ address, family: address.includes(':') ? 6 : 4 }]);

    await (await ssrfSafeFetch(input)).text();

    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options.hostname).toBe(address);
    expect(options).not.toHaveProperty('servername');
    expect(new Headers(options.headers as HeadersInit).get('host')).toBe(host);
  });

  it.each([
    '/v1/models',
    'ftp://api.example.com/v1/models',
    'file:///etc/passwd',
    'https://user:pass@api.example.com/v1/models',
    'https://@api.example.com/v1/models',
    'https://api.example.com/v1/models#fragment',
    'https://api.example.com/v1/models#',
    'https://api.example.com/v1 models',
    'https://api.example.com/v1\nmodels',
    'not a url',
  ])('rejects forbidden URL input %j before DNS or HTTP', async (input) => {
    await expect(ssrfSafeFetch(input)).rejects.toMatchObject({
      name: 'AppError',
      code: 'unsafe_provider_url',
    });
    expect(dnsLookup).not.toHaveBeenCalled();
    expect(httpsRequest).not.toHaveBeenCalled();
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('rejects a fragment on a URL object', async () => {
    await expect(
      ssrfSafeFetch(new URL('https://api.example.com/v1/models#fragment')),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
    expect(dnsLookup).not.toHaveBeenCalled();
    expect(httpsRequest).not.toHaveBeenCalled();
  });

  it.each([300, 301, 302, 303, 304, 305, 307, 308, 399])(
    'rejects redirect status %i with provider_redirect_blocked',
    async (status) => {
      installResponse(httpsRequest, {
        status,
        headers: { location: 'https://evil.example/steal', 'content-type': 'text/plain' },
        chunks: [Buffer.from('redirect body')],
      });

      await expect(ssrfSafeFetch('https://api.example.com/v1/models')).rejects.toMatchObject({
        name: 'AppError',
        code: 'provider_redirect_blocked',
      });
      expect(httpsRequest).toHaveBeenCalledOnce();
      expect(httpRequest).not.toHaveBeenCalled();
    },
  );

  it('sends Authorization only on the original request and never follows Location', async () => {
    installResponse(httpsRequest, {
      status: 302,
      headers: { location: 'https://evil.example/steal' },
    });

    await expect(
      ssrfSafeFetch('https://api.example.com/v1/models', {
        headers: { authorization: 'Bearer secret' },
      }),
    ).rejects.toMatchObject({ code: 'provider_redirect_blocked' });

    expect(httpsRequest).toHaveBeenCalledOnce();
    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(new Headers(options.headers as HeadersInit).get('authorization')).toBe('Bearer secret');
    expect(dnsLookup).toHaveBeenCalledOnce();
  });

  it('preserves response bytes, status, status text, and headers', async () => {
    const bytes = Buffer.from([0x00, 0xff, 0x41]);
    installResponse(httpsRequest, {
      status: 201,
      statusText: 'Created',
      headers: {
        'content-type': 'application/octet-stream',
        'x-request-id': 'request-123',
        'x-multiple': ['one', 'two'],
      },
      chunks: [bytes.subarray(0, 1), bytes.subarray(1)],
    });

    const response = await ssrfSafeFetch('https://api.example.com/v1/models');

    expect(response.status).toBe(201);
    expect(response.statusText).toBe('Created');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('x-request-id')).toBe('request-123');
    expect(response.headers.get('x-multiple')).toBe('one, two');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  });

  it.each([
    ['HEAD', 200],
    ['GET', 204],
  ])('returns a null response body for %s status %i', async (method, status) => {
    installResponse(httpsRequest, { status, chunks: [Buffer.from('ignored')] });

    const response = await ssrfSafeFetch('https://api.example.com/v1/models', { method });

    expect(response.status).toBe(status);
    expect(await response.text()).toBe('');
  });

  it.each([
    ['string', '{"model":"example"}', '{"model":"example"}'],
    ['Buffer', Buffer.from('buffer body'), Buffer.from('buffer body')],
    [
      'URLSearchParams',
      new URLSearchParams({ model: 'example', prompt: 'hello world' }),
      'model=example&prompt=hello+world',
    ],
  ])('writes a supported %s request body without dropping it', async (_label, body, expected) => {
    const response = await ssrfSafeFetch('https://api.example.com/v1/models', {
      method: 'POST',
      body: body as BodyInit,
      headers: { 'content-type': 'application/json' },
    });

    await response.text();
    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options.method).toBe('POST');
    expect(httpsRequests[0]?.write).toHaveBeenCalledWith(expected);
    expect(httpsRequests[0]?.end).toHaveBeenCalledOnce();
  });

  it.each([
    ['ArrayBuffer', new ArrayBuffer(4)],
    ['Uint8Array', new Uint8Array([1, 2, 3])],
    ['Blob', new Blob(['body'])],
    ['FormData', new FormData()],
    ['ReadableStream', new ReadableStream()],
  ])('rejects an unsupported %s request body instead of dropping it', async (_label, body) => {
    await expect(
      ssrfSafeFetch('https://api.example.com/v1/models', {
        method: 'POST',
        body: body as BodyInit,
      }),
    ).rejects.toMatchObject({ name: 'AppError', code: 'invalid_request' });
    expect(httpsRequest).not.toHaveBeenCalled();
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it('maps request errors to AppError.network', async () => {
    installRequestError(httpsRequest, new Error('socket reset'));

    await expect(ssrfSafeFetch('https://api.example.com/v1/models')).rejects.toMatchObject({
      name: 'AppError',
      code: 'network_error',
      retryable: true,
    });
  });

  it('maps response stream errors to AppError.network', async () => {
    installResponse(httpsRequest, { streamError: new Error('response interrupted') });

    await expect(ssrfSafeFetch('https://api.example.com/v1/models')).rejects.toMatchObject({
      name: 'AppError',
      code: 'network_error',
      retryable: true,
    });
  });

  it('passes through the AbortSignal and maps an in-flight abort to AppError.timeout', async () => {
    const controller = new AbortController();
    httpsRequests = installResponse(httpsRequest, { holdOpen: true });
    const pending = ssrfSafeFetch('https://api.example.com/v1/models', {
      signal: controller.signal,
    });

    await vi.waitFor(() => expect(httpsRequest).toHaveBeenCalledOnce());
    const options = httpsRequest.mock.calls[0]?.[1] as RequestOptions;
    expect(options.signal).toBe(controller.signal);

    controller.abort();

    await expect(pending).rejects.toMatchObject({
      name: 'AppError',
      code: 'timeout',
      retryable: true,
    });
    expect(httpsRequests[0]?.destroy).toHaveBeenCalled();
  });

  it('maps an abort during DNS lookup to AppError.timeout without waiting for DNS', async () => {
    let finishLookup!: (answers: Array<{ address: string; family: number }>) => void;
    dnsLookup.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishLookup = resolve;
        }),
    );
    const controller = new AbortController();
    const pending = ssrfSafeFetch('https://api.example.com/v1/models', {
      signal: controller.signal,
    });

    await vi.waitFor(() => expect(dnsLookup).toHaveBeenCalledOnce());
    controller.abort();

    await expect(pending).rejects.toMatchObject({
      name: 'AppError',
      code: 'timeout',
      retryable: true,
    });
    expect(httpsRequest).not.toHaveBeenCalled();
    expect(httpRequest).not.toHaveBeenCalled();
    finishLookup([{ address: '93.184.216.34', family: 4 }]);
  }, 500);

  it('maps an already-aborted signal to AppError.timeout without making a request', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      ssrfSafeFetch('https://api.example.com/v1/models', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AppError', code: 'timeout' });
    expect(httpsRequest).not.toHaveBeenCalled();
    expect(httpRequest).not.toHaveBeenCalled();
  });
});
