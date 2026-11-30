import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendProviderPath,
  isLoopbackIpAddress,
  isPublicIpAddress,
  normalizeCustomBaseUrl,
  resolveSafeAddresses,
  validateCustomBaseUrl,
} from '@/lib/server/ssrf';

const dnsLookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => {
  const dns = { lookup: dnsLookup };
  return { ...dns, default: dns };
});

function testEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...overrides };
}

beforeEach(() => {
  dnsLookup.mockReset();
});

describe('custom provider Base URL normalization', () => {
  it.each([
    ['https://api.example.com', 'https://api.example.com/v1'],
    ['https://api.example.com/', 'https://api.example.com/v1'],
    ['https://api.example.com/v1/', 'https://api.example.com/v1'],
    ['https://api.example.com/v1/v1/', 'https://api.example.com/v1'],
    ['https://api.example.com/custom/v1', 'https://api.example.com/custom/v1'],
  ])('normalizes %s', (raw, expected) => {
    expect(normalizeCustomBaseUrl(raw, testEnv())).toBe(expected);
  });

  it.each([
    'http://api.example.com/v1',
    'file:///etc/passwd',
    'https://user:pass@api.example.com/v1',
    'https://api.example.com/v1?key=secret',
    'https://api.example.com/v1#fragment',
    'https://api example.com/v1',
    'https://api.example.com/v 1',
    'not a url',
  ])('rejects %s', (raw) => {
    expect(() => normalizeCustomBaseUrl(raw, testEnv())).toThrow(
      expect.objectContaining({ code: 'unsafe_provider_url' }),
    );
  });

  it('rejects empty query and fragment delimiters instead of silently dropping them', () => {
    expect(() => normalizeCustomBaseUrl('https://api.example.com/v1?', testEnv())).toThrow(
      expect.objectContaining({ code: 'unsafe_provider_url' }),
    );
    expect(() => normalizeCustomBaseUrl('https://api.example.com/v1#', testEnv())).toThrow(
      expect.objectContaining({ code: 'unsafe_provider_url' }),
    );
  });

  it('allows loopback HTTP only with the exact local flag', () => {
    expect(() => normalizeCustomBaseUrl('http://127.0.0.1:8080/v1', testEnv())).toThrow();
    expect(
      normalizeCustomBaseUrl(
        'http://127.0.0.1:8080/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).toBe('http://127.0.0.1:8080/v1');
    expect(() =>
      normalizeCustomBaseUrl(
        'http://127.0.0.1:8080/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: 'true' }),
      ),
    ).toThrow(expect.objectContaining({ code: 'unsafe_provider_url' }));
  });

  it('lets syntactically valid public HTTP reach DNS validation in local mode', () => {
    expect(
      normalizeCustomBaseUrl(
        'http://api.example.com/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).toBe('http://api.example.com/v1');
  });

  it('never enables non-HTTP protocols with the local flag', () => {
    expect(() =>
      normalizeCustomBaseUrl(
        'ftp://127.0.0.1/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).toThrow(expect.objectContaining({ code: 'unsafe_provider_url' }));
  });

  it.each([
    ['https://api.example.com/v1', '/models', 'https://api.example.com/v1/models'],
    ['https://api.example.com/v1/', '/models', 'https://api.example.com/v1/models'],
    ['https://api.example.com', 'models', 'https://api.example.com/v1/models'],
    ['https://api.example.com/custom', '/models', 'https://api.example.com/custom/v1/models'],
  ])('appends %s and %s as %s', (baseUrl, path, expected) => {
    expect(appendProviderPath(baseUrl, path)).toBe(expected);
  });
});

describe('IP classification', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '168.63.129.16',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '2001::1',
    '2001:2::1',
    '2001:10::1',
    '2001:20::1',
    '2001:30::1',
    '2001:db8::1',
    '2002::1',
    '3ffe::1',
    '3fff::1',
    '5f00::1',
  ])('blocks non-public address %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
  ])('allows public address %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(true);
  });

  it.each(['', 'not-an-ip', '999.1.1.1', '1.2.3', '2001:::1', ' 8.8.8.8', '8.8.8.8 '])(
    'fails closed for malformed address %s',
    (address) => {
      expect(isPublicIpAddress(address)).toBe(false);
    },
  );
});

describe('loopback IP classification', () => {
  it.each(['127.0.0.1', '127.255.255.255', '::1', '::ffff:127.0.0.1'])(
    'recognizes loopback address %s',
    (address) => {
      expect(isLoopbackIpAddress(address)).toBe(true);
    },
  );

  it.each([
    '126.255.255.255',
    '128.0.0.1',
    '10.0.0.1',
    '::',
    '::ffff:8.8.8.8',
    'fc00::1',
    'invalid',
  ])('does not classify %s as loopback', (address) => {
    expect(isLoopbackIpAddress(address)).toBe(false);
  });
});

describe('safe DNS address resolution', () => {
  it('returns every public answer using verbatim all-address lookup', async () => {
    const answers = [
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    dnsLookup.mockResolvedValue(answers);

    await expect(resolveSafeAddresses('api.example.com', testEnv())).resolves.toEqual([
      '8.8.8.8',
      '2606:4700:4700::1111',
    ]);
    expect(dnsLookup).toHaveBeenCalledWith('api.example.com', { all: true, verbatim: true });
  });

  it('rejects mixed public and private answers', async () => {
    dnsLookup.mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ]);

    await expect(resolveSafeAddresses('api.example.com', testEnv())).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
  });

  it('rejects loopback answers without the local flag', async () => {
    dnsLookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

    await expect(resolveSafeAddresses('localhost', testEnv())).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
  });

  it('accepts an all-loopback answer set only with the local flag', async () => {
    dnsLookup.mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
      { address: '::1', family: 6 },
    ]);

    await expect(
      resolveSafeAddresses('localhost', testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' })),
    ).resolves.toEqual(['127.0.0.1', '::1']);
  });

  it('rejects private answers even with the local flag', async () => {
    dnsLookup.mockResolvedValue([{ address: '10.0.0.1', family: 4 }]);

    await expect(
      resolveSafeAddresses('lan.example', testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' })),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects mixed loopback and public answers in local mode', async () => {
    dnsLookup.mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
      { address: '8.8.8.8', family: 4 },
    ]);

    await expect(
      resolveSafeAddresses('mixed.example', testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' })),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects mixed loopback and private answers in local mode', async () => {
    dnsLookup.mockResolvedValue([
      { address: '::1', family: 6 },
      { address: '192.168.1.1', family: 4 },
    ]);

    await expect(
      resolveSafeAddresses('mixed.example', testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' })),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects empty DNS answers', async () => {
    dnsLookup.mockResolvedValue([]);

    await expect(resolveSafeAddresses('empty.example', testEnv())).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
  });

  it('rejects malformed DNS addresses instead of trusting the answer family', async () => {
    dnsLookup.mockResolvedValue([{ address: 'not-an-address', family: 4 }]);

    await expect(resolveSafeAddresses('malformed.example', testEnv())).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
  });

  it('converts DNS failures to safe non-retryable AppErrors', async () => {
    dnsLookup.mockRejectedValue(new Error('lookup failed for 10.0.0.1'));

    const validation = resolveSafeAddresses('failing.example', testEnv());
    await expect(validation).rejects.toMatchObject({
      name: 'AppError',
      code: 'unsafe_provider_url',
      httpStatus: 400,
      retryable: false,
      userMessage: 'This provider URL is not allowed. Use a public HTTPS API endpoint.',
    });
    await expect(validation).rejects.not.toThrow('10.0.0.1');
  });
});

describe('custom provider Base URL validation', () => {
  it('returns the normalized URL when every DNS answer is public', async () => {
    dnsLookup.mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '1.1.1.1', family: 4 },
    ]);

    await expect(validateCustomBaseUrl('https://api.example.com/v1/v1/', testEnv())).resolves.toBe(
      'https://api.example.com/v1',
    );
  });

  it('allows loopback HTTP for an all-loopback DNS answer set in local mode', async () => {
    dnsLookup.mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
      { address: '::1', family: 6 },
    ]);

    await expect(
      validateCustomBaseUrl(
        'http://localhost:8080/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).resolves.toBe('http://localhost:8080/v1');
  });

  it('allows a loopback literal over HTTP in local mode', async () => {
    dnsLookup.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

    await expect(
      validateCustomBaseUrl(
        'http://127.0.0.1:8080/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).resolves.toBe('http://127.0.0.1:8080/v1');
  });

  it('allows an IPv6 loopback literal over HTTP in local mode', async () => {
    dnsLookup.mockResolvedValue([{ address: '::1', family: 6 }]);

    await expect(
      validateCustomBaseUrl(
        'http://[::1]:8080/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).resolves.toBe('http://[::1]:8080/v1');
    expect(dnsLookup).toHaveBeenCalledWith('::1', { all: true, verbatim: true });
  });

  it('rejects public HTTP even with the local flag and public DNS answers', async () => {
    dnsLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);

    await expect(
      validateCustomBaseUrl(
        'http://api.example.com/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects private HTTP answers even with the local flag', async () => {
    dnsLookup.mockResolvedValue([{ address: '10.0.0.1', family: 4 }]);

    await expect(
      validateCustomBaseUrl(
        'http://lan.example/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects mixed loopback and private HTTP answers even with the local flag', async () => {
    dnsLookup.mockResolvedValue([
      { address: '127.0.0.1', family: 4 },
      { address: '192.168.1.1', family: 4 },
    ]);

    await expect(
      validateCustomBaseUrl(
        'http://mixed.example/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
  });

  it('rejects HTTP before DNS when the local flag is absent', async () => {
    await expect(
      validateCustomBaseUrl('http://127.0.0.1:8080/v1', testEnv()),
    ).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
    expect(dnsLookup).not.toHaveBeenCalled();
  });

  it('allows HTTPS loopback only with the local flag', async () => {
    dnsLookup.mockResolvedValue([{ address: '::1', family: 6 }]);

    await expect(validateCustomBaseUrl('https://localhost/v1', testEnv())).rejects.toMatchObject({
      code: 'unsafe_provider_url',
    });
    await expect(
      validateCustomBaseUrl(
        'https://localhost/v1',
        testEnv({ MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1' }),
      ),
    ).resolves.toBe('https://localhost/v1');
  });

  it('rejects malformed URLs before DNS', async () => {
    await expect(
      validateCustomBaseUrl('https://user:pass@api.example.com/v1', testEnv()),
    ).rejects.toMatchObject({ code: 'unsafe_provider_url' });
    expect(dnsLookup).not.toHaveBeenCalled();
  });
});
