import type { UIMessage } from 'ai';
import { applyInjectedUserMessages } from './apply-injected-user-messages';

const user = (id: string, text = id): UIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
});

const assistant = (
  id: string,
  parts: UIMessage['parts'],
): UIMessage => ({
  id,
  role: 'assistant',
  parts,
});

it('inserts the injected user message after the frozen assistant parts', () => {
  const messages = [
    user('u1'),
    assistant('a1', [
      { type: 'text', text: 'first' },
      { type: 'text', text: 'second' },
    ]),
  ];

  expect(
    applyInjectedUserMessages(messages, [
      {
        message: user('u2', 'steer'),
        assistantMessageId: 'a1',
        assistantPartCount: 1,
      },
    ]),
  ).toEqual([
    user('u1'),
    assistant('a1', [{ type: 'text', text: 'first' }]),
    user('u2', 'steer'),
    {
      ...assistant('a1', [{ type: 'text', text: 'second' }]),
      id: 'a1::inject-1',
    },
  ]);
});

it('keeps a newly injected user message visible before the next assistant tokens arrive', () => {
  const messages = [
    user('u1'),
    assistant('a1', [{ type: 'text', text: 'done' }]),
  ];

  expect(
    applyInjectedUserMessages(messages, [
      {
        message: user('u2', 'steer'),
        assistantMessageId: 'a1',
        assistantPartCount: 1,
      },
    ]),
  ).toEqual([
    user('u1'),
    assistant('a1', [{ type: 'text', text: 'done' }]),
    user('u2', 'steer'),
  ]);
});

it('splits the same assistant message across multiple injections', () => {
  const messages = [
    user('u1'),
    assistant('a1', [
      { type: 'text', text: 'one' },
      { type: 'text', text: 'two' },
      { type: 'text', text: 'three' },
    ]),
  ];

  expect(
    applyInjectedUserMessages(messages, [
      {
        message: user('u2'),
        assistantMessageId: 'a1',
        assistantPartCount: 1,
      },
      {
        message: user('u3'),
        assistantMessageId: 'a1',
        assistantPartCount: 2,
      },
    ]),
  ).toEqual([
    user('u1'),
    assistant('a1', [{ type: 'text', text: 'one' }]),
    user('u2'),
    {
      ...assistant('a1', [{ type: 'text', text: 'two' }]),
      id: 'a1::inject-1',
    },
    user('u3'),
    {
      ...assistant('a1', [{ type: 'text', text: 'three' }]),
      id: 'a1::inject-2',
    },
  ]);
});
