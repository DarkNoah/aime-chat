export const markdownLinkRules = `- You may format with GitHub-flavored Markdown.
- When referencing a real local file, use a Markdown link with a path relative to the current workspace root. The leading ./ is optional.
  * Use a plain label and put the optional line number inside the target, as in [app.py](./abs/path/app.py:12) or [app.py](abs/path/app.py:12).
  * Use ![title](./media/file.png) to display an image, audio clip, or video inline. Use [title](./media/file.png) for an ordinary text link to the same file.
  * If a file path has spaces, wrap the target in angle brackets, as in [My Report.md](<./My Project/My Report.md:3>).
  * Do not wrap markdown links in backticks, or put backticks inside the label or target. This confuses the markdown renderer.
  * Do not use URIs like file://, vscode://, https://, or sandbox:/ for file links.
  * Do not provide ranges of lines.
  * Avoid repeating the same filename multiple times when one grouping is clearer.`;

export const formattingRules = `### Formatting rules

Your answer is being rendered by an application for the user. Follow these guidelines to make sure your answer is rendered correctly:

${markdownLinkRules}`;
