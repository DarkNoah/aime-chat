import type { UIMessage } from 'ai';
import { isThreadReasoning } from './chat-thinking';

const assistant = (parts: UIMessage['parts'], id = 'assistant'): UIMessage => ({
  id,
  role: 'assistant',
  parts,
});

describe('isThreadReasoning', () => {
  it('is true while the last assistant reasoning part is streaming', () => {
    expect(
      isThreadReasoning(
        [assistant([{ type: 'reasoning', text: '', state: 'streaming' }])],
        'streaming',
      ),
    ).toBe(true);
  });

  it('clears after reasoning-end marks the part done', () => {
    expect(
      isThreadReasoning(
        [assistant([{ type: 'reasoning', text: '', state: 'done' }])],
        'streaming',
      ),
    ).toBe(false);
  });

  it('clears when the thread stops even if reasoning is still streaming', () => {
    expect(
      isThreadReasoning(
        [assistant([{ type: 'reasoning', text: '', state: 'streaming' }])],
        'ready',
      ),
    ).toBe(false);
  });

  it('ignores earlier assistant messages after a new user turn', () => {
    expect(
      isThreadReasoning(
        [
          assistant([{ type: 'reasoning', text: '', state: 'streaming' }]),
          { id: 'user', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        ],
        'streaming',
      ),
    ).toBe(false);
  });
});
