import { getLastReasoningSegment } from './reasoning-display';

describe('getLastReasoningSegment', () => {
  it('returns the last paragraph of the current thinking text', () => {
    expect(
      getLastReasoningSegment(
        '先检查目录结构。\n\n然后读取配置文件。\n\n现在开始核对接口返回。',
      ),
    ).toBe('现在开始核对接口返回。');
  });

  it('keeps a single paragraph intact when there is no blank line', () => {
    expect(getLastReasoningSegment('第一行\n第二行\n第三行')).toBe(
      '第一行\n第二行\n第三行',
    );
  });

  it('returns empty text for blank input', () => {
    expect(getLastReasoningSegment('   ')).toBe('');
    expect(getLastReasoningSegment()).toBe('');
  });
});
