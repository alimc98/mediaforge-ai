import { describe, expect, it } from 'vitest';
import { safeJoin, sanitizeFilename } from '@/lib/server/paths';
import path from 'path';

describe('safeJoin', () => {
  const base = path.resolve('/tmp/mediaforge-test');

  it('resolves normal relative paths', () => {
    expect(safeJoin(base, 'generated/img.png')).toBe(path.join(base, 'generated', 'img.png'));
  });

  it('throws on path traversal', () => {
    expect(() => safeJoin(base, '../../etc/passwd')).toThrow();
  });

  it('throws on absolute escape', () => {
    expect(() => safeJoin(base, 'C:/Windows/system32')).toThrow();
  });
});

describe('sanitizeFilename', () => {
  it('strips directories', () => {
    expect(sanitizeFilename('../../evil.png')).toBe('evil.png');
  });
  it('removes dangerous characters', () => {
    expect(sanitizeFilename('my file<>:"|?*.png')).toBe('my_file_.png');
  });
  it('limits length', () => {
    const long = 'a'.repeat(300) + '.png';
    expect(sanitizeFilename(long).length).toBeLessThanOrEqual(120);
  });
});