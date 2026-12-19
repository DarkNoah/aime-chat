export function normalizeBrowserUrl(value: string) {
  const input = value.trim();
  const url = new URL(
    /^[a-z][a-z\d+.-]*:/i.test(input) && !/^localhost:\d+/i.test(input)
      ? input
      : `${/^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(input) ? 'http' : 'https'}://${input}`,
  );
  if (
    !['http:', 'https:', 'file:', 'data:'].includes(url.protocol) &&
    url.href !== 'about:blank'
  ) {
    throw new Error('Use an HTTP, HTTPS, file URL, or about:blank.');
  }
  return url.href;
}
