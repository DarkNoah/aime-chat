/**
 * Electron's user agent as plain Chrome reports it, without the app and
 * `Electron/x` product tokens. Sites such as WeChat Channels use `is-electron`
 * and send Electron user agents back to their login page.
 */
export function chromeUserAgent(userAgent: string) {
  return userAgent
    .replace(/\(KHTML, like Gecko\) .*?(?=Chrome\/)/, '(KHTML, like Gecko) ')
    .replace(/ Electron\/\S+/, '');
}
