const normalizeOrigin = (value: string, isProduction: boolean): string | null => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && (isProduction || parsed.protocol !== 'http:')) return null;
    return parsed.origin;
  } catch {
    return null;
  }
};

export function isAllowedApiOrigin(
  origin: string | undefined,
  appUrl: string | undefined,
  configuredOrigins: string | undefined,
  isProduction: boolean,
  deploymentUrl?: string,
): boolean {
  // Requests without Origin are same-origin, server-to-server, or non-browser requests.
  if (!origin) return true;

  const requestOrigin = normalizeOrigin(origin, isProduction);
  if (!requestOrigin) return false;

  const allowed = [
    appUrl || '',
    deploymentUrl || '',
    ...(configuredOrigins || '').split(','),
  ]
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => normalizeOrigin(value, isProduction))
    .filter((value): value is string => value !== null);

  return allowed.includes(requestOrigin);
}
