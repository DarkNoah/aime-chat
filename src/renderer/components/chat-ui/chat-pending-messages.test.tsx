import '@testing-library/jest-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';
import { usePendingMessages } from '@/renderer/hooks/use-pending-messages';
import type { PendingChatMessage } from '@/types/chat';
import { ChatPendingMessages } from './chat-pending-messages';

jest.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn() },
}));

const getPendingMessages = jest.fn();
const updatePendingMessage = jest.fn();
const removePendingMessage = jest.fn();
const unsubscribe = jest.fn();
let listener: (event: any) => void;

const pending = (id: string, editing = false): PendingChatMessage => ({
  id,
  editing,
  message: { id, role: 'user', parts: [{ type: 'text', text: `text ${id}` }] },
});

function Harness({ threadId }: { threadId: string }) {
  const messages = usePendingMessages(threadId);
  return (
    <ChatPendingMessages
      key={threadId}
      threadId={threadId}
      messages={messages}
    />
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  getPendingMessages.mockResolvedValue([pending('a'), pending('b')]);
  updatePendingMessage.mockResolvedValue(true);
  removePendingMessage.mockResolvedValue(true);
  Object.defineProperty(window, 'electron', {
    configurable: true,
    value: {
      ipcRenderer: {
        on: (_channel: string, callback: (event: any) => void) => {
          listener = callback;
          return unsubscribe;
        },
      },
      mastra: {
        getPendingMessages,
        updatePendingMessage,
        removePendingMessage,
      },
    },
  });
});

it('lists queued messages and drops them once consumed', async () => {
  render(<Harness threadId="thread-1" />);
  expect(await screen.findByText('text a')).toBeInTheDocument();
  expect(screen.getByText('text b')).toBeInTheDocument();

  act(() => listener({ data: { chatId: 'other', messages: [] } }));
  expect(screen.getByText('text a')).toBeInTheDocument();

  act(() => listener({ data: { chatId: 'thread-1', messages: [] } }));
  expect(screen.queryByTestId('chat-pending-messages')).not.toBeInTheDocument();
});

it('holds a message before editing and saves the new text', async () => {
  render(<Harness threadId="thread-1" />);
  await screen.findByText('text a');
  fireEvent.click(screen.getAllByLabelText('common.edit')[0]);

  const editor = await screen.findByRole('textbox');
  expect(updatePendingMessage).toHaveBeenLastCalledWith('thread-1', 'a', {
    editing: true,
  });
  expect(screen.queryByLabelText('common.save')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('common.cancel')).not.toBeInTheDocument();
  fireEvent.change(editor, { target: { value: 'changed' } });
  fireEvent.keyDown(editor, { key: 'Enter' });

  await waitFor(() =>
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument(),
  );
  expect(updatePendingMessage).toHaveBeenLastCalledWith('thread-1', 'a', {
    text: 'changed',
    editing: false,
  });
});

it('removes a queued message when the edited text is cleared', async () => {
  render(<Harness threadId="thread-1" />);
  await screen.findByText('text a');
  fireEvent.click(screen.getAllByLabelText('common.edit')[0]);

  const editor = await screen.findByRole('textbox');
  fireEvent.change(editor, { target: { value: '   ' } });
  fireEvent.blur(editor);

  await waitFor(() =>
    expect(removePendingMessage).toHaveBeenCalledWith('thread-1', 'a'),
  );
  expect(updatePendingMessage).not.toHaveBeenCalledWith(
    'thread-1',
    'a',
    expect.objectContaining({ text: '' }),
  );
});

it('does not open the editor for a message that was already consumed', async () => {
  updatePendingMessage.mockResolvedValue(false);
  render(<Harness threadId="thread-1" />);
  await screen.findByText('text a');
  await act(async () => {
    fireEvent.click(screen.getAllByLabelText('common.edit')[0]);
  });
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('removes a queued message', async () => {
  render(<Harness threadId="thread-1" />);
  await screen.findByText('text b');
  await act(async () => {
    fireEvent.click(screen.getAllByLabelText('common.delete')[1]);
  });
  expect(removePendingMessage).toHaveBeenCalledWith('thread-1', 'b');
});

it('releases the held message when the thread is left mid-edit', async () => {
  const { unmount } = render(<Harness threadId="thread-1" />);
  await screen.findByText('text a');
  fireEvent.click(screen.getAllByLabelText('common.edit')[0]);
  await screen.findByRole('textbox');

  unmount();
  expect(updatePendingMessage).toHaveBeenCalledWith('thread-1', 'a', {
    editing: false,
  });
  expect(unsubscribe).toHaveBeenCalled();
});

it('releases a hold left behind by a reload', async () => {
  getPendingMessages.mockResolvedValue([pending('a', true)]);
  render(<Harness threadId="thread-1" />);
  await waitFor(() =>
    expect(updatePendingMessage).toHaveBeenCalledWith('thread-1', 'a', {
      editing: false,
    }),
  );
});
