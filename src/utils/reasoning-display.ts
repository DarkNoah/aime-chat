export function getLastReasoningSegment(text?: string): string {
  if (!text) return '';

  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const paragraphs = normalized
    .split(/\n\s*\n/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (paragraphs.length > 0) {
    return paragraphs[paragraphs.length - 1];
  }

  const lines = normalized
    .split('\n')
    .map((segment) => segment.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? normalized;
}
