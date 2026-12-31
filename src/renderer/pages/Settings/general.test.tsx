import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useGlobal } from '@/renderer/hooks/use-global';
import General from './general';

jest.mock('@/renderer/hooks/use-global', () => ({ useGlobal: jest.fn() }));
jest.mock('@/renderer/hooks/use-title', () => ({
  useHeader: () => ({ setTitle: jest.fn() }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/renderer/components/language-toggle', () => () => null);
jest.mock('@/renderer/components/chat-ui/chat-agent-selector', () => ({
  ChatAgentSelector: () => null,
}));

it.each([undefined, false, true])(
  'shows demo mode from appInfo (%s) and saves the opposite value',
  async (demoMode) => {
    const getAppInfo = jest.fn();
    const saveSettings = jest.fn();
    (useGlobal as jest.Mock).mockReturnValue({
      appInfo: { demoMode },
      getAppInfo,
    });
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        app: { saveSettings },
        requestLog: { getEnabled: async () => false },
      },
    });

    render(<General />);
    const toggle = screen.getByRole('switch', { name: 'settings.demo_mode' });
    expect(toggle).toHaveAttribute('aria-checked', String(demoMode ?? false));
    fireEvent.click(toggle);
    expect(saveSettings).toHaveBeenCalledWith({
      id: 'demoMode',
      value: !demoMode,
    });
    await waitFor(() => expect(getAppInfo).toHaveBeenCalledTimes(1));
  },
);
