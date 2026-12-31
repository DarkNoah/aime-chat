import { useEffect, useState } from 'react';
import { ThemeProvider } from 'next-themes';
import { I18nProvider } from '../components/provider/i18n-provider';
import { FloatingAssistantView } from './floating-assistant-view';
import '../styles/globals.css';
import './floating-assistant.css';

export function FloatingAssistantApp() {
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('system');

  useEffect(() => {
    document.documentElement.classList.add('floating-assistant-root');
    document.body.classList.add('floating-assistant-root');
    window.electron.app
      .getInfo()
      .then((info) => {
        setTheme(info?.shouldUseDarkColors ? 'dark' : 'light');
        return undefined;
      })
      .catch(() => undefined);

    return () => {
      document.documentElement.classList.remove('floating-assistant-root');
      document.body.classList.remove('floating-assistant-root');
    };
  }, []);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme={theme}
      forcedTheme={theme === 'system' ? undefined : theme}
      enableSystem
      disableTransitionOnChange
    >
      <I18nProvider>
        <FloatingAssistantView />
      </I18nProvider>
    </ThemeProvider>
  );
}
