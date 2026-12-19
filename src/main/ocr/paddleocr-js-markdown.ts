type ImageInput = {
  width: number;
  height: number;
  data?: Uint8Array;
};

export type PaddleStructureRunResult = {
  image: ImageInput;
  regions: {
    type: string;
    bbox: [number, number, number, number];
    table?: {
      matched?: {
        html: string;
        cellTexts: string[];
      };
    };
  }[];
  stages: {
    ocr: {
      result?: {
        text: string;
        box: { x: number; y: number; width: number; height: number };
      }[];
    };
  };
};

function tableHtml(
  table?: PaddleStructureRunResult['regions'][number]['table'],
) {
  const matched = table?.matched;
  return matched?.cellTexts.some((text) => text.trim())
    ? `<table>${matched.html}</table>`
    : '';
}

export function documentMarkdown({
  regions,
  stages,
  image,
}: PaddleStructureRunResult) {
  const blocks = regions.map(({ type, bbox, table }) => ({
    type,
    bbox,
    html: tableHtml(table),
    lines: [] as string[],
  }));
  const tables = blocks.filter((block) => block.html);
  const headings = blocks.filter(
    ({ type }) => type === 'doc_title' || type === 'paragraph_title',
  );
  const candidates = [...tables, ...headings, ...blocks];
  for (const { text, box } of stages.ocr.result ?? []) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const block = candidates.find(
      ({ bbox: [left, top, right, bottom] }) =>
        x >= left && x <= right && y >= top && y <= bottom,
    );
    if (block) block.lines.push(text);
    else
      blocks.push({
        type: 'text',
        bbox: [box.x, box.y, box.x, box.y],
        html: '',
        lines: [text],
      });
  }

  const center = image.width / 2;
  if (
    !regions.some(({ bbox }) => bbox[2] < center) ||
    !regions.some(({ bbox }) => bbox[0] > center)
  ) {
    blocks.sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
  }
  return blocks
    .map(({ html, type, lines }) => {
      if (html) return html;
      if (!lines.length) return '';
      if (type === 'doc_title') return `# ${lines.join(' ')}`;
      if (type === 'paragraph_title') return `## ${lines.join(' ')}`;
      return lines.join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}
