import { getAuthBaseUrl, isAuthEnabled, normalizeAuthBaseUrl } from './config';

describe('auth config', () => {
  const original = process.env.AUTH_BASE_URL;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.AUTH_BASE_URL;
    } else {
      process.env.AUTH_BASE_URL = original;
    }
  });

  it('treats missing or blank values as disabled', () => {
    expect(normalizeAuthBaseUrl(undefined)).toBeUndefined();
    expect(normalizeAuthBaseUrl('')).toBeUndefined();
    expect(normalizeAuthBaseUrl('   ')).toBeUndefined();
  });

  it('accepts http and https base URLs and strips the trailing slash', () => {
    expect(normalizeAuthBaseUrl('http://localhost:3000/')).toBe(
      'http://localhost:3000',
    );
    expect(normalizeAuthBaseUrl('https://auth.example.com')).toBe(
      'https://auth.example.com',
    );
  });

  it('rejects non-http URLs', () => {
    expect(normalizeAuthBaseUrl('aime-chat://login')).toBeUndefined();
    expect(normalizeAuthBaseUrl('not-a-url')).toBeUndefined();
  });

  it('reads AUTH_BASE_URL from the environment', () => {
    delete process.env.AUTH_BASE_URL;
    expect(isAuthEnabled()).toBe(false);

    process.env.AUTH_BASE_URL = 'http://localhost:3000';
    expect(getAuthBaseUrl()).toBe('http://localhost:3000');
    expect(isAuthEnabled()).toBe(true);
  });
});
