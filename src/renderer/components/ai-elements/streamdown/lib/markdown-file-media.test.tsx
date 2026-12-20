import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MarkdownLinkContext } from './link';
import { MarkdownFileMedia } from './markdown-file-media';
import { ImageComponent } from './image';

// The DOM tests exercise media rendering, without loading the ESM AST walker.
jest.mock('unist-util-visit', () => ({ visit: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));
jest.mock('@/renderer/components/file-icon', () => ({
  FileIcon: () => <span data-testid="file-icon" />,
}));
jest.mock('react-photo-view', () => ({
  PhotoProvider: ({ children }: { children: ReactNode }) => children,
  PhotoView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock(
  '@/renderer/components/chat-ui/tool-message/local-file-actions',
  () => ({
    LocalFileActions: () => <span data-testid="file-actions" />,
  }),
);

describe('Markdown local media', () => {
  const getFileInfo = jest.fn();

  beforeEach(() => {
    getFileInfo.mockReset();
    getFileInfo.mockImplementation(async (filePath: string) => ({
      isExist: true,
      isFile: true,
      path: filePath,
      name: filePath.split('/').pop(),
    }));
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: { app: { getFileInfo, openPath: jest.fn() } },
    });
  });

  it('renders a workspace image from a relative markdown source', async () => {
    render(
      <MarkdownLinkContext.Provider
        value={{ workspace: '/tmp/chat', threadId: 'chat-1' }}
      >
        <MarkdownFileMedia src="./media/cover.png" alt="封面" />
      </MarkdownLinkContext.Provider>,
    );

    const image = await screen.findByRole('img', { name: '封面' });
    expect(image).toHaveAttribute('src', 'file:///tmp/chat/media/cover.png');
  });

  it('renders audio and video from markdown image syntax', async () => {
    const { rerender } = render(
      <MarkdownLinkContext.Provider
        value={{ workspace: '/tmp/chat', threadId: 'chat-1' }}
      >
        <MarkdownFileMedia src="./media/clip.mp3" alt="旁白" />
      </MarkdownLinkContext.Provider>,
    );

    await waitFor(() => {
      expect(document.querySelector('audio')).toHaveAttribute(
        'src',
        'file:///tmp/chat/media/clip.mp3',
      );
    });

    rerender(
      <MarkdownLinkContext.Provider
        value={{ workspace: '/tmp/chat', threadId: 'chat-1' }}
      >
        <MarkdownFileMedia src="./media/demo.mp4" alt="演示" />
      </MarkdownLinkContext.Provider>,
    );

    await waitFor(() => {
      expect(document.querySelector('video')).toHaveAttribute(
        'src',
        'file:///tmp/chat/media/demo.mp4',
      );
    });
  });

  it('renders a non-media local file as an attachment card', async () => {
    render(
      <MarkdownLinkContext.Provider
        value={{ workspace: '/tmp/chat', threadId: 'chat-1' }}
      >
        <MarkdownFileMedia src="./docs/report.pdf" alt="报告" />
      </MarkdownLinkContext.Provider>,
    );

    expect(await screen.findByText('报告')).toBeInTheDocument();
    expect(screen.getByTestId('file-icon')).toBeInTheDocument();
  });

  it('plays remote audio and video referenced with image syntax', () => {
    const { rerender } = render(
      <ImageComponent src="https://example.com/clip.mp3" alt="audio" />,
    );
    expect(document.querySelector('audio')).toHaveAttribute(
      'src',
      'https://example.com/clip.mp3',
    );

    rerender(<ImageComponent src="https://example.com/demo.mp4" alt="video" />);
    expect(document.querySelector('video')).toHaveAttribute(
      'src',
      'https://example.com/demo.mp4',
    );
  });
});
