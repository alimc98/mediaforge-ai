/** Semver-ish comparison (major.minor.patch); true when remote > current. */
export function isNewerVersion(remote: string, current: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.-]/)
      .slice(0, 3)
      .map((n) => Number(n) || 0);
  const [rMaj, rMin, rPat] = parse(remote);
  const [cMaj, cMin, cPat] = parse(current);
  if ((rMaj ?? 0) !== (cMaj ?? 0)) return (rMaj ?? 0) > (cMaj ?? 0);
  if ((rMin ?? 0) !== (cMin ?? 0)) return (rMin ?? 0) > (cMin ?? 0);
  return (rPat ?? 0) > (cPat ?? 0);
}
