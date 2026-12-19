import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import ThreadsList from './threads-list';

jest.mock('i18next', () => ({
  t: (key: string) => key,
}));

jest.mock('./ui/sidebar', () => ({
  SidebarMenuButton: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <div>{children}</div>,
}));

jest.mock('./delete-thread-dialog', () => ({
  DeleteThreadDialog: () => null,
}));

jest.mock('./ai-elements/shimmer', () => ({
  Shimmer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const threads = Array.from({ length: 7 }, (_, index) => ({
  id: `t${index + 1}`,
  title: `Chat ${index + 1}`,
  resourceId: 'default',
}));

const getThreads = jest.fn();

beforeEach(() => {
  getThreads.mockReset();
  getThreads.mockResolvedValue({
    items: threads,
    total: threads.length,
    hasMore: false,
  });
  Object.defineProperty(window, 'electron', {
    configurable: true,
    value: {
      mastra: { getThreads, deleteThread: jest.fn() },
      ipcRenderer: {
        on: jest.fn(),
        removeListener: jest.fn(),
      },
    },
  });
});

function renderList(path = '/chat') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThreadsList />
    </MemoryRouter>,
  );
}

describe('ThreadsList', () => {
  it('shows at most five personal chats and reveals the rest on demand', async () => {
    renderList();

    expect(await screen.findByText('Chat 1')).toBeInTheDocument();
    expect(screen.getByText('sidebar.personal_chat')).toBeInTheDocument();
    expect(screen.getByText('Chat 5')).toBeInTheDocument();
    expect(screen.queryByText('Chat 6')).not.toBeInTheDocument();
    expect(screen.queryByText('Chat 7')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sidebar.more_chats' }));

    await waitFor(() => {
      expect(screen.getByText('Chat 6')).toBeInTheDocument();
      expect(screen.getByText('Chat 7')).toBeInTheDocument();
    });
  });
});
