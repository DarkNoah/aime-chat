import { chromeUserAgent } from './user-agent';

const chrome =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.205 Safari/537.36';

describe('chromeUserAgent', () => {
  it('removes the Electron token', () => {
    expect(
      chromeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.205 Electron/35.7.5 Safari/537.36',
      ),
    ).toBe(chrome);
  });

  it('removes the app token, including names with spaces', () => {
    expect(
      chromeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) aime-chat/1.4.0 Chrome/134.0.6998.205 Electron/35.7.5 Safari/537.36',
      ),
    ).toBe(chrome);
    expect(
      chromeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Aime Chat/1.4.0 Chrome/134.0.6998.205 Electron/35.7.5 Safari/537.36',
      ),
    ).toBe(chrome);
  });

  it('leaves a Chrome user agent unchanged', () => {
    expect(chromeUserAgent(chrome)).toBe(chrome);
  });
});
