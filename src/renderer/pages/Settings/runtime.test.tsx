import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import Runtime from './runtime';
import type { RuntimeInfo } from '@/types/app';

jest.mock('@/renderer/hooks/use-title', () => ({
  useHeader: () => ({ setTitle: jest.fn() }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      if (key === 'settings.runtime_page.offline_cache_count') {
        return `${values?.count} packages`;
      }
      return key;
    },
  }),
}));
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn() },
}));
jest.mock('@/renderer/components/ui/scroll-area', () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
jest.mock('./runtime-migration', () => ({
  __esModule: true,
  default: () => null,
}));

const getRuntimeInfo = jest.fn<Promise<RuntimeInfo>, []>();

function createRuntimeInfo(
  packages: { name: string; version?: string }[] = [],
): RuntimeInfo {
  return {
    uv: {
      status: 'installed',
      installed: true,
      version: '0.9.0',
      path: '/runtime/bin/uv',
      pythonRuntime: {
        installed: true,
        pythonVersion: '3.12.12',
        pipVersion: '25.0',
      },
      packageCache: { packages },
    },
    bun: { status: 'not_installed', installed: false },
    node: { status: 'installed', installed: true, version: 'v22.0.0' },
    paddleOcr: { status: 'not_installed', installed: false, mode: 'default' },
    qwenAudio: { status: 'not_installed', installed: false },
  };
}

describe('Settings runtime UV cache', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        app: {
          getRuntimeInfo,
          installRuntime: jest.fn(),
          uninstallRuntime: jest.fn(),
          openPath: jest.fn(),
        },
      },
    });
  });

  it('shows cached offline packages in the UV row', async () => {
    getRuntimeInfo.mockResolvedValue(
      createRuntimeInfo([
        { name: 'numpy', version: '2.5.2' },
        { name: 'pandas', version: '2.3.0' },
      ]),
    );

    render(<Runtime />);

    expect(getRuntimeInfo).toHaveBeenCalledWith(true);
    const trigger = await screen.findByRole('button', {
      name: 'settings.runtime_page.offline_cache_expand',
    });
    expect(trigger).toHaveTextContent('settings.runtime_page.offline_cache');
    expect(trigger).toHaveTextContent('2 packages');
    expect(screen.queryByText('numpy 2.5.2')).not.toBeInTheDocument();

    fireEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByText('numpy 2.5.2')).toBeInTheDocument();
    });
    expect(screen.getByText('pandas 2.3.0')).toBeInTheDocument();
  });

  it('shows an empty cache hint after UV is installed', async () => {
    getRuntimeInfo.mockResolvedValue(createRuntimeInfo());

    render(<Runtime />);

    expect(
      await screen.findByText('settings.runtime_page.offline_cache_empty'),
    ).toBeInTheDocument();
  });
});
