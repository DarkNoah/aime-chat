/** @jest-environment node */
import { documentMarkdown } from './paddleocr-js-markdown';

describe('documentMarkdown', () => {
  it('renders titles, body text and tables from structure regions', () => {
    const markdown = documentMarkdown({
      image: { width: 100, height: 100, data: new Uint8Array() },
      regions: [
        { type: 'doc_title', bbox: [0, 0, 100, 20] },
        { type: 'paragraph_title', bbox: [0, 20, 100, 40] },
        { type: 'text', bbox: [0, 40, 100, 70] },
        {
          type: 'table',
          bbox: [0, 70, 100, 100],
          table: {
            matched: {
              html: '<tr><td>A</td></tr>',
              cellTexts: ['A'],
            },
          },
        },
      ],
      stages: {
        ocr: {
          result: [
            { text: 'Title', box: { x: 10, y: 5, width: 20, height: 10 } },
            { text: 'Section', box: { x: 10, y: 25, width: 20, height: 10 } },
            { text: 'Body', box: { x: 10, y: 50, width: 20, height: 10 } },
          ],
        },
      },
    });

    expect(markdown).toBe(
      ['# Title', '## Section', 'Body', '<table><tr><td>A</td></tr></table>'].join(
        '\n\n',
      ),
    );
  });
});
