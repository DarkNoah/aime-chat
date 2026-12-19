import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProjectsList from './project-list';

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

jest.mock('./chat-project/chat-project-dialog', () => ({
  ChatProjectDialog: () => null,
}));

jest.mock('./delete-thread-dialog', () => ({
  DeleteThreadDialog: () => null,
}));

jest.mock('./ai-elements/shimmer', () => ({
  Shimmer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const getList = jest.fn();
const getThreads = jest.fn();
const createThread = jest.fn();

beforeEach(() => {
  getList.mockReset();
  getThreads.mockReset();
  createThread.mockReset();
  getList.mockResolvedValue({
    items: [
      { id: 'p1', title: 'Alpha' },
      { id: 'p2', title: 'Beta' },
    ],
    total: 2,
    hasMore: false,
  });
  getThreads.mockImplementation(
    async ({ resourceId }: { resourceId?: string }) => {
      if (resourceId === 'project:p1') {
        return {
          items: [
            { id: 'th1', title: 'Alpha chat 1' },
            { id: 'th2', title: 'Alpha chat 2' },
          ],
          hasMore: false,
        };
      }
      return { items: [], hasMore: false };
    },
  );
  Object.defineProperty(window, 'electron', {
    configurable: true,
    value: {
      projects: { getList, deleteProject: jest.fn() },
      mastra: { getThreads, createThread, deleteThread: jest.fn() },
      ipcRenderer: {
        on: jest.fn(),
        removeListener: jest.fn(),
      },
    },
  });
});

function renderList(path = '/projects/p1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/projects/:id" element={<ProjectsList />} />
        <Route path="*" element={<ProjectsList />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProjectsList', () => {
  it('nests project chat threads under the matching project', async () => {
    renderList('/projects/p1?thread=th2');

    expect(await screen.findByText('sidebar.project_chat')).toBeInTheDocument();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(await screen.findByText('Alpha chat 1')).toBeInTheDocument();
    expect(screen.getByText('Alpha chat 2')).toBeInTheDocument();
    expect(getThreads).toHaveBeenCalledWith({
      page: 0,
      size: 20,
      resourceId: 'project:p1',
    });
  });

  it('loads a project thread list after expanding the project', async () => {
    renderList('/chat');

    expect(await screen.findByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('Alpha chat 1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));

    await waitFor(() => {
      expect(screen.getByText('Alpha chat 1')).toBeInTheDocument();
    });
  });

  it('loads every project without a load-more control', async () => {
    getList.mockImplementation(async ({ page }: { page: number }) => {
      if (page === 0) {
        return {
          items: Array.from({ length: 50 }, (_, index) => ({
            id: `p${index + 1}`,
            title: `Project ${index + 1}`,
          })),
          total: 52,
          hasMore: true,
        };
      }
      return {
        items: [
          { id: 'p51', title: 'Project 51' },
          { id: 'p52', title: 'Project 52' },
        ],
        total: 52,
        hasMore: false,
      };
    });

    renderList('/chat');

    expect(await screen.findByText('Project 1')).toBeInTheDocument();
    expect(screen.getByText('Project 52')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'sidebar.load_more_projects' }),
    ).not.toBeInTheDocument();
    expect(getList).toHaveBeenCalledTimes(2);
  });
});
