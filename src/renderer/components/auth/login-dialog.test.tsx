import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { LoginDialog } from './login-dialog';

const mockSignIn = jest.fn();
const mockSetLoginOpen = jest.fn();
let mockEnabled = true;
let mockLoginOpen = true;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key === 'auth.sign_in_title' ? 'auth.sign_in_title' : key,
  }),
}));

jest.mock('@/renderer/hooks/use-auth', () => ({
  useAuth: () => ({
    enabled: mockEnabled,
    loginOpen: mockLoginOpen,
    setLoginOpen: mockSetLoginOpen,
    signIn: mockSignIn,
  }),
}));

jest.mock('@/renderer/hooks/use-global', () => ({
  useGlobal: () => ({
    appInfo: {
      name: 'Aime Chat',
    },
  }),
}));

jest.mock('@/renderer/components/app-logo', () => ({
  AppLogo: () => <img alt="logo" />,
}));

describe('LoginDialog', () => {
  beforeEach(() => {
    mockEnabled = true;
    mockLoginOpen = true;
    mockSignIn.mockReset();
    mockSetLoginOpen.mockReset();
  });

  it('renders account and password fields only', () => {
    render(<LoginDialog />);

    expect(screen.getByLabelText('auth.account')).toBeInTheDocument();
    expect(screen.getByLabelText('auth.password')).toBeInTheDocument();
    expect(screen.getByText('auth.sign_in_title')).toBeInTheDocument();
    expect(screen.queryByText(/google/i)).not.toBeInTheDocument();
  });

  it('submits account and password', async () => {
    mockSignIn.mockResolvedValue({ user: { id: '1' } });
    render(<LoginDialog />);

    fireEvent.change(screen.getByLabelText('auth.account'), {
      target: { value: 'ada@example.com' },
    });
    fireEvent.change(screen.getByLabelText('auth.password'), {
      target: { value: 'secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'auth.sign_in' }));

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith({
        account: 'ada@example.com',
        password: 'secret',
      });
    });
  });

  it('does not render when auth is disabled', () => {
    mockEnabled = false;
    render(<LoginDialog />);
    expect(screen.queryByText('auth.sign_in')).not.toBeInTheDocument();
  });
});
