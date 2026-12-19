import {
  isChainOfThoughtPart,
  isStandaloneChatToolPart,
  splitChatMessageParts,
} from './chat-tool-grouping';

const tool = (name: string, id = name) => ({
  type: `tool-${name}`,
  toolCallId: id,
});

describe('chat tool grouping', () => {
  it('keeps AskUserQuestion, IntelligentUI and Message out of the tool chain', () => {
    expect(isStandaloneChatToolPart(tool('AskUserQuestion'))).toBe(true);
    expect(isStandaloneChatToolPart(tool('IntelligentUI'))).toBe(true);
    expect(isStandaloneChatToolPart(tool('InteractiveHtml'))).toBe(true);
    expect(isStandaloneChatToolPart(tool('Message'))).toBe(true);
    expect(isChainOfThoughtPart(tool('Read'))).toBe(true);
    expect(isChainOfThoughtPart(tool('Message'))).toBe(false);
  });

  it('renders Message independently and splits surrounding tool chains', () => {
    expect(
      splitChatMessageParts([
        tool('Read', 'read-1'),
        { type: 'reasoning' },
        tool('Message', 'message-1'),
        tool('Bash', 'bash-1'),
        tool('AskUserQuestion', 'ask-1'),
        tool('IntelligentUI', 'ui-1'),
      ]),
    ).toEqual([
      {
        type: 'chain',
        start: 0,
        parts: [tool('Read', 'read-1')],
      },
      {
        type: 'part',
        part: tool('Message', 'message-1'),
        index: 2,
      },
      {
        type: 'chain',
        start: 3,
        parts: [tool('Bash', 'bash-1')],
      },
      {
        type: 'part',
        part: tool('AskUserQuestion', 'ask-1'),
        index: 4,
      },
      {
        type: 'part',
        part: tool('IntelligentUI', 'ui-1'),
        index: 5,
      },
    ]);
  });
});
