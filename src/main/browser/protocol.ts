/* eslint-disable no-script-url -- javascript: is listed only to refuse OS handoff. */
/** Schemes the embedded Chromium tab can render itself. */
const INTERNAL_PROTOCOLS = new Set([
  'http:',
  'https:',
  'file:',
  'data:',
  'blob:',
  'about:',
  'chrome-error:',
]);

/** Extra schemes that may appear as subresource or worker requests. */
const NETWORK_PROTOCOLS = new Set([
  ...INTERNAL_PROTOCOLS,
  'ws:',
  'wss:',
  'chrome:',
  'chrome-extension:',
  'devtools:',
  'filesystem:',
]);

const BLOCKED_EXTERNAL_PROTOCOLS = new Set(['javascript:', 'vbscript:']);

const USER_GESTURE_EVENTS = new Set([
  'mouseDown',
  'pointerDown',
  'touchStart',
  'gestureTap',
  'gestureTapDown',
  'keyDown',
  'rawKeyDown',
]);

/** Match Chromium's transient user-activation window. */
export const USER_GESTURE_WINDOW_MS = 5000;

function protocolOf(value: string): string | undefined {
  try {
    return new URL(value).protocol;
  } catch {
    return undefined;
  }
}

/** Empty popup URLs and in-tab pages stay inside the browser view. */
export function isInternalBrowserUrl(value: string) {
  if (!value) return true;
  const protocol = protocolOf(value);
  return !!protocol && INTERNAL_PROTOCOLS.has(protocol);
}

export function isAllowedBrowserRequest(value: string) {
  const protocol = protocolOf(value);
  return !!protocol && NETWORK_PROTOCOLS.has(protocol);
}

/** Custom schemes such as `mailto:` may be handed to the OS. */
export function canOpenExternalProtocol(value: string) {
  const protocol = protocolOf(value);
  return (
    !!protocol &&
    !NETWORK_PROTOCOLS.has(protocol) &&
    !BLOCKED_EXTERNAL_PROTOCOLS.has(protocol)
  );
}

export function isUserGestureInput(type: string) {
  return USER_GESTURE_EVENTS.has(type);
}

export function hasRecentUserGesture(lastAt: number, now = Date.now()) {
  return lastAt > 0 && now - lastAt <= USER_GESTURE_WINDOW_MS;
}
