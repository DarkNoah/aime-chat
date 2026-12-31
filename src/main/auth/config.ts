export const AUTH_PROTOCOL_SCHEME = 'org.noah.aime-chat';

export function normalizeAuthBaseUrl(
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return undefined;
    }
    return trimmed.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

export function getAuthBaseUrl(): string | undefined {
  return normalizeAuthBaseUrl(process.env.AUTH_BASE_URL);
}

export function isAuthEnabled(): boolean {
  return Boolean(getAuthBaseUrl());
}

export function getAuthOrigin(baseUrl: string): string {
  return new URL(baseUrl).origin;
}
