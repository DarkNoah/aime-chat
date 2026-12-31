import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { WindowModeToggle } from './window-mode-toggle';

const setWindowMode = jest.fn();
let currentMode: 'normal' | 'compact' | 'floating' = 'normal';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('../../hooks/use-global', () => ({
  useGlobal: () => ({
    appInfo: {
      windowMode: {
        configured: 'normal',
        current: currentMode,
      },
    },
    setWindowMode,
  }),
}));

describe('WindowModeToggle', () => {
  beforeEach(() => {
    currentMode = 'normal';
    setWindowMode.mockReset().mockResolvedValue({
      configured: 'normal',
      current: 'compact',
    });
  });

  it('temporarily switches from the chat window mode menu', async () => {
    render(<WindowModeToggle />);

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'chat.window_mode' }),
      { key: 'ArrowDown' },
    );
    fireEvent.click(
      screen.getByRole('menuitemradio', {
        name: 'settings.window_mode_compact',
      }),
    );

    await waitFor(() => {
      expect(setWindowMode).toHaveBeenCalledWith('compact', false);
    });
  });

  it('can switch to floating assistant mode from the chat thread', async () => {
    render(<WindowModeToggle />);

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'chat.window_mode' }),
      { key: 'ArrowDown' },
    );
    fireEvent.click(
      screen.getByRole('menuitemradio', {
        name: 'settings.window_mode_floating',
      }),
    );

    await waitFor(() => {
      expect(setWindowMode).toHaveBeenCalledWith('floating', false);
    });
  });
});
