/* eslint-disable no-script-url -- Regression test for rejecting script URLs. */
import { normalizeBrowserUrl } from './url';

describe('browser URLs', () => {
  it.each([
    ['localhost:3000', 'http://localhost:3000/'],
    ['127.0.0.1:8080/a', 'http://127.0.0.1:8080/a'],
    ['example.com', 'https://example.com/'],
    ['about:blank', 'about:blank'],
  ])('normalizes %s', (input, expected) =>
    expect(normalizeBrowserUrl(input)).toBe(expected),
  );

  it.each(['javascript:alert(1)', 'devtools://inspect', 'chrome://settings'])(
    'rejects application/internal URL %s',
    (url) => {
      expect(() => normalizeBrowserUrl(url)).toThrow();
    },
  );
});
