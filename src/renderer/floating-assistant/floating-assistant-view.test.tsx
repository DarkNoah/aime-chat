import '@testing-library/jest-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  getNearestEditorFromDOMNode,
} from 'lexical';
import { AppChannel } from '@/types/ipc-channel';
import type { FloatingAssistantState } from '@/types/app';
import { FloatingAssistantView } from './floating-assistant-view';

const restoreFromFloatingAssistant = jest.fn();
const setWindowMode = jest.fn();
const moveFloatingAssistant = jest.fn();
const getFloatingAssistantState = jest.fn();
const submitFloatingAssistantMessage = jest.fn();
const stopFloatingAssistant = jest.fn();
const screenCapture = jest.fn();
let updateState: (state: FloatingAssistantState) => void;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name: string }) =>
      options?.name ? `${key} ${options.name}` : key,
  }),
}));

jest.mock('../components/ai-elements/streamdown', () => ({
  Streamdown: ({
    children,
    isAnimating,
  }: {
    children: string;
    isAnimating: boolean;
  }) => (
    <div data-testid="markdown" data-animating={isAnimating}>
      {children}
    </div>
  ),
}));
jest.mock('../components/ai-elements/streamdown/lib/link', () => ({
  MarkdownLinkContext: React.createContext({}),
}));

const showView = async () => {
  render(<FloatingAssistantView />);
  await screen.findByText('Hello from the assistant');
  return screen.getByRole('textbox');
};

const dropFiles = (input: HTMLElement, ...files: File[]) =>
  fireEvent.drop(input, { dataTransfer: { types: ['Files'], files } });

const insertText = (input: HTMLElement, text: string) =>
  act(() => {
    getNearestEditorFromDOMNode(input)!.update(
      () => $getRoot().selectEnd().insertRawText(text),
      { discrete: true },
    );
  });

describe('FloatingAssistantView', () => {
  beforeAll(() => {
    Range.prototype.getBoundingClientRect = () =>
      document.body.getBoundingClientRect();
    Range.prototype.getClientRects = () => document.body.getClientRects();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    restoreFromFloatingAssistant.mockResolvedValue({ current: 'normal' });
    setWindowMode.mockResolvedValue({ current: 'normal' });
    getFloatingAssistantState.mockResolvedValue({
      threadId: 'thread-1',
      text: 'Hello from the assistant',
      status: 'idle',
    });
    submitFloatingAssistantMessage.mockResolvedValue({ ok: true });
    stopFloatingAssistant.mockResolvedValue({ ok: true });
    screenCapture.mockResolvedValue({
      success: true,
      filePath: '/tmp/aime-screenshot-1.png',
    });
    (window as any).electron = {
      app: {
        getInfo: jest.fn().mockResolvedValue({ name: 'AIME Chat' }),
        getAssistantSoulLibrary: jest.fn().mockResolvedValue({
          enabled: false,
          assistants: [],
        }),
        getPathForFile: (file: File) => `/tmp/${file.name}`,
        getFloatingAssistantState,
        restoreFromFloatingAssistant,
        moveFloatingAssistant,
        setWindowMode,
        submitFloatingAssistantMessage,
        stopFloatingAssistant,
        screenCapture,
      },
      ipcRenderer: {
        on: jest.fn((channel, callback) => {
          if (channel === AppChannel.FloatingAssistantStateChanged)
            updateState = callback;
          return jest.fn();
        }),
      },
    };
  });

  it('renders Markdown below the input and keeps the right-click shortcut', async () => {
    const input = await showView();
    const message = screen.getByTestId('markdown');
    expect(screen.queryByText('AIME Chat')).not.toBeInTheDocument();
    expect(input.closest('form')).toHaveClass('floating-assistant-glass');
    expect(message.closest('.floating-assistant-reply')).toHaveClass(
      'floating-assistant-glass',
    );
    expect(input.compareDocumentPosition(message)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen.queryByText('floating_assistant.restore_hint'),
    ).not.toBeInTheDocument();
    fireEvent.contextMenu(message);
    expect(restoreFromFloatingAssistant).toHaveBeenCalledTimes(1);
  });

  it('switches to normal mode only on double-click or keyboard activation', async () => {
    await showView();
    const icon = screen.getByRole('button', {
      name: 'floating_assistant.icon_label',
    });
    fireEvent.click(icon);
    expect(setWindowMode).not.toHaveBeenCalled();
    expect(restoreFromFloatingAssistant).not.toHaveBeenCalled();
    fireEvent.doubleClick(icon);
    expect(setWindowMode).toHaveBeenCalledWith({
      mode: 'normal',
      persist: false,
    });
    fireEvent.keyDown(icon, { key: 'Enter' });
    expect(setWindowMode).toHaveBeenCalledTimes(2);
  });

  it('drags from the original screen coordinates and stops when capture ends', async () => {
    await showView();
    const icon = screen.getByRole('button', {
      name: 'floating_assistant.icon_label',
    });
    icon.setPointerCapture = jest.fn();
    const pointer = (type: string, screenX: number, screenY: number) =>
      fireEvent(
        icon,
        Object.assign(
          new MouseEvent(type, { bubbles: true, screenX, screenY, button: 0 }),
          { pointerId: 1, isPrimary: true },
        ),
      );
    pointer('pointerdown', 100, 120);
    pointer('pointermove', 102, 120);
    expect(moveFloatingAssistant).not.toHaveBeenCalled();
    pointer('pointermove', 140, 150);
    expect(moveFloatingAssistant).toHaveBeenCalledWith(
      window.screenX + 40,
      window.screenY + 30,
    );
    pointer('lostpointercapture', 140, 150);
    pointer('pointermove', 155, 175);
    expect(moveFloatingAssistant).toHaveBeenCalledTimes(1);
    expect(setWindowMode).not.toHaveBeenCalled();
  });

  it('inserts newlines with Shift+Enter and ignores IME confirmation', async () => {
    const input = await showView();
    expect(input).toHaveAttribute('contenteditable', 'true');
    insertText(input, '第一行');
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(submitFloatingAssistantMessage).not.toHaveBeenCalled();
    insertText(input, '第二行');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(input.textContent).toBe(''));
    expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
      [{ type: 'text', text: '第一行\n第二行' }],
      { threadId: 'thread-1' },
    );
  });

  it('submits the message when clicking the send button and disables it when empty', async () => {
    const input = await showView();
    const sendButton = screen.getByRole('button', {
      name: 'floating_assistant.send',
    });
    expect(sendButton).toBeDisabled();
    insertText(input, '   ');
    expect(sendButton).toBeDisabled();
    insertText(input, 'Hello');
    expect(sendButton).toBeEnabled();
    fireEvent.click(sendButton);
    await waitFor(() => expect(input.textContent).toBe(''));
    expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
      [{ type: 'text', text: '   Hello' }],
      { threadId: 'thread-1' },
    );
    expect(sendButton).toBeDisabled();
  });

  it('shows a stop button while streaming with empty input and switches to send when typing', async () => {
    const input = await showView();
    await act(async () => {
      updateState({
        threadId: 'thread-1',
        text: 'Streaming...',
        status: 'streaming',
      });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
    const stopButton = screen.getByRole('button', {
      name: 'floating_assistant.stop',
    });
    expect(stopButton).toBeEnabled();
    fireEvent.click(stopButton);
    expect(stopFloatingAssistant).toHaveBeenCalledWith({
      threadId: 'thread-1',
    });
    insertText(input, 'Follow up');
    expect(
      screen.getByRole('button', { name: 'floating_assistant.send' }),
    ).toBeEnabled();
  });

  it('supports adding files and taking a screenshot from the attachment menu', async () => {
    const input = await showView();
    const menuTrigger = screen.getByRole('button', {
      name: 'floating_assistant.attach_menu',
    });
    fireEvent.keyDown(menuTrigger, { key: 'Enter' });
    expect(
      await screen.findByRole('menuitem', {
        name: 'common.add_photos_or_files',
      }),
    ).toBeInTheDocument();
    const captureItem = await screen.findByRole('menuitem', {
      name: 'common.screen_capture',
    });
    fireEvent.click(captureItem);
    await waitFor(() =>
      expect(screenCapture).toHaveBeenCalledWith({ mode: 'selection' }),
    );
    expect(
      await screen.findByRole('button', { name: /aime-screenshot-1.png/ }),
    ).toBeInTheDocument();
    const fileInput = input
      .closest('form')!
      .querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File(['hello'], 'picked.txt', { type: 'text/plain' })],
      },
    });
    expect(
      await screen.findByRole('button', { name: /picked.txt/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'floating_assistant.send' }),
    );
    await waitFor(() =>
      expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
        [
          {
            type: 'file',
            filename: 'aime-screenshot-1.png',
            mediaType: 'image/png',
            url: 'file:///tmp/aime-screenshot-1.png',
            path: '/tmp/aime-screenshot-1.png',
          },
          {
            type: 'file',
            filename: 'picked.txt',
            mediaType: 'text/plain',
            url: 'file:///tmp/picked.txt',
            path: '/tmp/picked.txt',
          },
        ],
        { threadId: 'thread-1' },
      ),
    );
  });

  it('inserts a file at the drop position and sends parts in reading order', async () => {
    const input = await showView();
    insertText(input, 'AB');
    const range = document.createRange();
    range.setStart(input.querySelector('[data-lexical-text]')!.firstChild!, 1);
    range.collapse(true);
    const original = document.caretRangeFromPoint;
    document.caretRangeFromPoint = () => range;
    try {
      dropFiles(input, new File(['note'], 'note.md'));
    } finally {
      document.caretRangeFromPoint = original;
    }
    expect(input).toContainElement(
      await screen.findByRole('button', { name: /note.md/ }),
    );
    act(() => {
      getNearestEditorFromDOMNode(input)!.update(
        () => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) selection.insertText(' + ');
        },
        { discrete: true },
      );
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
        [
          { type: 'text', text: 'A' },
          expect.objectContaining({ type: 'file', filename: 'note.md' }),
          { type: 'text', text: ' + B' },
        ],
        { threadId: 'thread-1' },
      ),
    );
  });

  it('deduplicates local attachments, supports removal and sends files without text', async () => {
    const input = await showView();
    const document = new File(['content'], 'note #1.txt', {
      type: 'text/plain',
    });
    dropFiles(input, document, new File(['other'], 'other.md'));
    dropFiles(input, document);
    expect(input).toHaveFocus();
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(
      screen.getByRole('button', { name: 'floating_assistant.send' }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /other.md/ }));
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /note/ })).toBeNull(),
    );
    expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
      [
        {
          type: 'file',
          filename: 'note #1.txt',
          path: '/tmp/note #1.txt',
          mediaType: 'text/plain',
          url: 'file:///tmp/note%20%231.txt',
        },
      ],
      { threadId: 'thread-1' },
    );
  });

  it('sends image data and retains both the draft and attachments on failure', async () => {
    const input = await showView();
    submitFloatingAssistantMessage.mockResolvedValueOnce({
      ok: false,
      error: 'offline',
    });
    insertText(input, 'Describe this');
    dropFiles(input, new File(['test'], 'sample.png', { type: 'image/png' }));
    fireEvent.keyDown(input, { key: 'Enter' });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('offline');
    expect(alert).toHaveClass('sr-only');
    expect(screen.getByTitle('offline')).toHaveAccessibleName(
      'floating_assistant.icon_label',
    );
    expect(input).toHaveTextContent('Describe this');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /sample.png/ })).toBeEnabled(),
    );
    expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
      [
        { type: 'text', text: 'Describe this' },
        expect.objectContaining({
          type: 'file',
          mediaType: 'image/png',
          url: 'data:image/png;base64,dGVzdA==',
          path: '/tmp/sample.png',
        }),
      ],
      { threadId: 'thread-1' },
    );
    expect(screen.getByRole('status')).toHaveAttribute('data-status', 'error');
  });

  it('keeps drafts, attachments and submissions scoped to the displayed thread', async () => {
    const first = await showView();
    insertText(first, 'Private draft');
    dropFiles(first, new File(['content'], 'first.md'));
    act(() =>
      updateState({
        threadId: 'thread-2',
        projectId: 'p',
        status: 'idle',
        text: 'Second',
      }),
    );
    const second = screen.getByRole('textbox');
    expect(screen.queryByText('Hello from the assistant')).toBeNull();
    expect(second.textContent).toBe('');
    expect(screen.queryByRole('button', { name: /first.md/ })).toBeNull();
    insertText(second, 'Second draft');
    fireEvent.keyDown(second, { key: 'Enter' });
    await waitFor(() =>
      expect(submitFloatingAssistantMessage).toHaveBeenCalledWith(
        [{ type: 'text', text: 'Second draft' }],
        { threadId: 'thread-2', projectId: 'p' },
      ),
    );
    act(() =>
      updateState({ threadId: 'thread-1', status: 'idle', text: 'First' }),
    );
    expect(screen.getByRole('textbox')).toHaveTextContent('Private draft');
    expect(
      await screen.findByRole('button', { name: /first.md/ }),
    ).toBeEnabled();
  });

  it.each(['submitted', 'streaming', 'idle', 'error'] as const)(
    'removes the whole reply panel when %s without text',
    async (status) => {
      await showView();
      await act(async () => {
        updateState({ text: '  ', status });
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });
      });
      expect(document.querySelector('.floating-assistant-reply')).toBeNull();
      expect(screen.queryByRole('group')).toBeNull();
      expect(screen.getByRole('status')).toHaveAttribute(
        'data-status',
        status === 'streaming' ? 'submitted' : status,
      );
    },
  );

  it('shows compact tool badges with brief descriptions and hides them as soon as tools finish', async () => {
    await showView();
    act(() =>
      updateState({
        threadId: 'thread-1',
        text: '',
        status: 'streaming',
        tools: [
          { name: 'Read', description: 'src/app.ts' },
          { name: 'WebSearch', description: 'aime chat' },
          { name: 'Exec' },
          { name: 'Write', description: 'README.md' },
        ],
      }),
    );
    const bar = await screen.findByRole('group', {
      name: 'floating_assistant.status.tool',
    });
    expect(bar).toHaveTextContent('Read');
    expect(bar).toHaveTextContent('src/app.ts');
    expect(bar).toHaveTextContent('WebSearch');
    expect(bar).toHaveTextContent('aime chat');
    expect(bar).toHaveTextContent('Exec');
    expect(screen.getByTitle('Read: src/app.ts')).toBeInTheDocument();
    expect(screen.getByText('+1')).toHaveAttribute('title', 'Write: README.md');
    expect(screen.getByRole('status')).toHaveAttribute('data-status', 'tool');
    expect(document.querySelector('.floating-assistant-reply')).toBeNull();
    act(() =>
      updateState({
        threadId: 'thread-1',
        status: 'streaming',
        text: '**Result**',
      }),
    );
    expect(await screen.findByTestId('markdown')).toHaveTextContent(
      '**Result**',
    );
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('updates the status icon and renders streaming text through Streamdown', async () => {
    await showView();
    const badge = screen.getByRole('status');
    expect(badge).toHaveAttribute('data-status', 'idle');
    act(() =>
      updateState({ threadId: 'thread-1', text: '', status: 'submitted' }),
    );
    expect(badge).toHaveAttribute('data-status', 'submitted');
    expect(screen.queryByText('floating_assistant.thinking')).toBeNull();
    expect(document.querySelector('.floating-assistant-reply')).toBeNull();
    act(() =>
      updateState({
        threadId: 'thread-1',
        text: '**Hello**',
        status: 'streaming',
      }),
    );
    expect(await screen.findByTestId('markdown')).toHaveTextContent(
      '**Hello**',
    );
    expect(badge).toHaveAttribute('data-status', 'streaming');
    expect(screen.getByTestId('markdown')).toHaveAttribute(
      'data-animating',
      'true',
    );
    await act(async () => {
      updateState({
        threadId: 'thread-1',
        text: 'pending',
        status: 'streaming',
      });
      updateState({ threadId: 'thread-1', text: 'finished', status: 'idle' });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
    expect(screen.getByTestId('markdown')).toHaveTextContent('finished');
    expect(badge).toHaveAttribute('data-status', 'idle');
    act(() => updateState({ threadId: 'thread-1', text: '', status: 'error' }));
    expect(badge).toHaveAttribute('data-status', 'error');
  });
});
