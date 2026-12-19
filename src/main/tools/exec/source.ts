import { init, parse, type Import } from 'es-module-lexer';

/**
 * Wraps model-written code as the default export of an ES module so that
 * top-level `await` and `return` work, while static imports stay at module
 * scope where the QuickJS module loader resolves them.
 */
export async function execModuleSource(code: string) {
  let imports: readonly Import[] = [];
  try {
    await init();
    [imports] = parse(code);
  } catch {
    // Unparseable code is passed through so QuickJS reports the syntax error.
  }
  let body = '';
  let hoisted = '';
  let cursor = 0;
  for (const item of imports.filter(({ type }) => type === 'static')) {
    body += code.slice(cursor, item.importStart);
    hoisted += `${code.slice(item.importStart, item.importEnd)};\n`;
    cursor = item.importEnd;
  }
  body += code.slice(cursor);
  return `${hoisted}export default (async () => {\n${body}\n})();\n`;
}
