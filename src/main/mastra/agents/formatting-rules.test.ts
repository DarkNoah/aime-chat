import { formattingRules, markdownLinkRules } from './formatting-rules';

describe('formatting rules', () => {
  it('tells the model how to link local files and inline media', () => {
    expect(markdownLinkRules).toContain(
      '[app.py](./abs/path/app.py:12)',
    );
    expect(markdownLinkRules).toContain(
      '![title](./media/file.png)',
    );
    expect(formattingRules).toContain('### Formatting rules');
    expect(formattingRules).toContain(markdownLinkRules);
  });
});
