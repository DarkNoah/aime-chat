/* eslint-disable no-script-url -- Regression tests for rejecting script URLs. */
import {
  canOpenExternalProtocol,
  hasRecentUserGesture,
  isAllowedBrowserRequest,
  isInternalBrowserUrl,
  isUserGestureInput,
  USER_GESTURE_WINDOW_MS,
} from './protocol';

describe('browser protocol handling', () => {
  it.each([
    'https://example.com/',
    'http://localhost:3000/',
    'file:///tmp/page.html',
    'about:blank',
    'about:srcdoc',
    'data:text/html,hi',
    'blob:https://example.com/id',
    'chrome-error://chromewebdata/',
  ])('keeps %s inside the tab', (url) => {
    expect(isInternalBrowserUrl(url)).toBe(true);
    expect(isAllowedBrowserRequest(url)).toBe(true);
    expect(canOpenExternalProtocol(url)).toBe(false);
  });

  it('allows an empty popup URL without handing it to the OS', () => {
    expect(isInternalBrowserUrl('')).toBe(true);
    expect(canOpenExternalProtocol('')).toBe(false);
  });

  it.each(['wss://example.com/socket', 'chrome-extension://abc/icon.png'])(
    'permits %s only as a resource',
    (url) => {
      expect(isAllowedBrowserRequest(url)).toBe(true);
      expect(isInternalBrowserUrl(url)).toBe(false);
      expect(canOpenExternalProtocol(url)).toBe(false);
    },
  );

  it.each(['mailto:hello@example.com', 'custom-app://open', 'tel:10086'])(
    'reserves %s for external handling',
    (url) => {
      expect(isInternalBrowserUrl(url)).toBe(false);
      expect(isAllowedBrowserRequest(url)).toBe(false);
      expect(canOpenExternalProtocol(url)).toBe(true);
    },
  );

  it.each(['javascript:alert(1)', 'vbscript:msgbox(1)', 'invalid url'])(
    'rejects %s for both navigation and external handling',
    (url) => {
      expect(isInternalBrowserUrl(url)).toBe(false);
      expect(isAllowedBrowserRequest(url)).toBe(false);
      expect(canOpenExternalProtocol(url)).toBe(false);
    },
  );

  it('treats clicks and typing as user gestures', () => {
    expect(isUserGestureInput('mouseDown')).toBe(true);
    expect(isUserGestureInput('keyDown')).toBe(true);
    expect(isUserGestureInput('mouseMove')).toBe(false);
  });

  it('expires user activation after the Chromium window', () => {
    expect(hasRecentUserGesture(1_000, 1_000 + USER_GESTURE_WINDOW_MS)).toBe(
      true,
    );
    expect(
      hasRecentUserGesture(1_000, 1_000 + USER_GESTURE_WINDOW_MS + 1),
    ).toBe(false);
    expect(hasRecentUserGesture(0, 1_000)).toBe(false);
  });
});
