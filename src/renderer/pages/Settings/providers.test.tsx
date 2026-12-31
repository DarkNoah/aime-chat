import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import Providers from './providers';

jest.mock('@/renderer/hooks/use-title', () => ({
  useHeader: () => ({ setTitle: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('@/renderer/hooks/use-models-catalog', () => ({
  useModelsCatalog: () => ({}),
}));

jest.mock('@/renderer/components/ui/scroll-area', () => ({
  ScrollArea: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

jest.mock('@/renderer/components/provider-icon', () => ({
  __esModule: true,
  default: () => <div data-testid="provider-icon" />,
}));

const hubProvider = {
  id: 'Aime Chat',
  name: 'Aime Chat',
  type: 'openai',
  isActive: true,
  isStatic: true,
  readOnly: true,
  hasChatModel: true,
};

const localProvider = {
  id: 'openai',
  name: 'OpenAI',
  type: 'openai',
  isActive: true,
  isStatic: false,
  hasChatModel: true,
};

describe('Providers hub list', () => {
  const getList = jest.fn();
  const getProviderTypeList = jest.fn();
  const getModelList = jest.fn();
  const update = jest.fn();
  const remove = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    getList.mockResolvedValue([hubProvider, localProvider]);
    getProviderTypeList.mockResolvedValue([]);
    getModelList.mockResolvedValue([
      { id: 'hub-model', name: 'Hub Model', isActive: true },
    ]);
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        providers: {
          getList,
          getProviderTypeList,
          getModelList,
          update,
          delete: remove,
        },
        ipcRenderer: {
          on: jest.fn(() => jest.fn()),
        },
      },
    });
  });

  it('shows the hub provider without edit or delete actions', async () => {
    render(<Providers />);

    expect(await screen.findByText('Aime Chat')).toBeInTheDocument();
    expect(screen.getByText('OpenAI')).toBeInTheDocument();

    expect(
      screen.getAllByRole('button', { name: 'common.model' }),
    ).toHaveLength(2);
    expect(document.querySelectorAll('.lucide-square-pen')).toHaveLength(1);
    expect(document.querySelectorAll('.lucide-trash')).toHaveLength(1);
  });

  it('opens hub models as a read-only list', async () => {
    render(<Providers />);
    expect(await screen.findByText('Aime Chat')).toBeInTheDocument();

    const modelButtons = screen.getAllByRole('button', {
      name: 'common.model',
    });
    fireEvent.click(modelButtons[0]);

    expect(await screen.findByText('Hub Model')).toBeInTheDocument();
    expect(screen.queryByText('providers.add_model')).not.toBeInTheDocument();
    expect(screen.queryByText('common.save')).not.toBeInTheDocument();
    expect(screen.queryByText('common.edit')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(getModelList).toHaveBeenCalledWith('Aime Chat');
    });
  });
});
