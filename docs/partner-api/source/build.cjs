/*
 * Builds the ezBIReport partner integration guide as Word files (English and Vietnamese).
 *
 *   node build.cjs <output-folder>
 *
 * Needs the `docx` npm package (v9) on the module path, for example
 * `npm install docx@9` in a temporary folder and NODE_PATH pointing at its node_modules.
 * The text lives in content.cjs; this file only lays it out. PDF copies are made with
 * export-pdf.ps1 (Microsoft Word), which also fills in the table of contents.
 */
const fs = require('fs');
const path = require('path');
const {
  AlignmentType, BorderStyle, VerticalAlign, Document, Footer, Header, HeadingLevel, LevelFormat, Packer, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType,
} = require('docx');
const { build: content, meta } = require('./content.cjs');

const FONT = 'Arial';
const MONO = 'Consolas';
const TEAL = '11766B';
const DARK = '0F3D38';
const INK = '1F2A2C';
const MUTED = '5B6B6E';
const LINE = 'D5DEDC';
const PAGE_W = 11906; // A4
const MARGIN = 1080; // 0.75 in
const CONTENT_W = PAGE_W - 2 * MARGIN;

/** `code` and **bold** inside a text string become separate runs. */
function runs(text, base = {}) {
  return String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(part => {
    if (part.startsWith('**')) return new TextRun({ ...base, text: part.slice(2, -2), bold: true });
    if (part.startsWith('`')) return new TextRun({ ...base, text: part.slice(1, -1), font: MONO, size: (base.size ?? 21) - 2, color: '0B5D54' });
    return new TextRun({ ...base, text: part });
  });
}

const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder };

function table(block, last) {
  const widths = block.widths.map(w => Math.round(w * CONTENT_W));
  widths[widths.length - 1] = CONTENT_W - widths.slice(0, -1).reduce((a, b) => a + b, 0);
  const row = (cells, head) => new TableRow({
    tableHeader: head,
    cantSplit: true,
    children: cells.map((text, i) => new TableCell({
      borders,
      width: { size: widths[i], type: WidthType.DXA },
      shading: head ? { fill: 'E6F2EF', type: ShadingType.CLEAR, color: 'auto' } : undefined,
      margins: { top: 70, bottom: 70, left: 110, right: 110 },
      children: String(text).split('\n').map(line => new Paragraph({ spacing: { before: 0, after: 0 }, children: runs(line, { size: 18, bold: head, color: head ? DARK : INK }) })),
    })),
  });
  return [
    new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: widths, rows: [row(block.head, true), ...block.rows.map(r => row(r, false))] }),
    // Word needs a paragraph after a table; at the very end it must not spill onto a new page.
    last ? new Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' }, children: [new TextRun({ text: '', size: 2 })] })
      : new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
  ];
}

function code(text) {
  const lines = text.replace(/\s+$/, '').split('\n');
  return lines.map((line, i) => new Paragraph({
    shading: { fill: 'F2F5F4', type: ShadingType.CLEAR, color: 'auto' },
    border: { left: { style: BorderStyle.SINGLE, size: 18, color: TEAL, space: 8 } },
    indent: { left: 160, right: 80 },
    spacing: { before: i === 0 ? 60 : 0, after: i === lines.length - 1 ? 160 : 0, line: 250 },
    keepLines: true,
    keepNext: i < lines.length - 1 && lines.length <= 30,
    children: [new TextRun({ text: line.length ? line : ' ', font: MONO, size: 16, color: '17323A' })],
  }));
}

function note(block) {
  const color = block.kind === 'warn' ? 'B54708' : TEAL;
  const fill = block.kind === 'warn' ? 'FEF6EE' : 'EEF7F5';
  return [new Paragraph({
    shading: { fill, type: ShadingType.CLEAR, color: 'auto' },
    border: { left: { style: BorderStyle.SINGLE, size: 24, color, space: 8 } },
    indent: { left: 160, right: 80 },
    spacing: { before: 80, after: 160, line: 276 },
    children: [new TextRun({ text: `${block.title}  `, bold: true, color }), ...runs(block.text)],
  })];
}

let listInstance = 0;
function render(blocks) {
  const out = [];
  blocks.forEach((b, index) => {
    switch (b.t) {
      case 'h1': out.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: !!b.newPage, spacing: { before: b.newPage ? 120 : 480, after: 200 }, children: [new TextRun(b.text)] })); break;
      case 'h2': out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(b.text)] })); break;
      case 'h3': out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(b.text)] })); break;
      case 'p': out.push(new Paragraph({ spacing: { after: 140, line: 288 }, children: runs(b.text) })); break;
      case 'ul': for (const item of b.items) out.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 70, line: 276 }, children: runs(item) })); out.push(new Paragraph({ spacing: { after: 60 }, children: [] })); break;
      case 'ol': { const instance = ++listInstance; for (const item of b.items) out.push(new Paragraph({ numbering: { reference: 'steps', level: 0, instance }, spacing: { after: 80, line: 276 }, children: runs(item) })); out.push(new Paragraph({ spacing: { after: 60 }, children: [] })); break; }
      case 'code': out.push(...code(b.text)); break;
      case 'table': out.push(...table(b, index === blocks.length - 1)); break;
      case 'note': out.push(...note(b)); break;
      case 'toc': out.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 240 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 6 } }, children: [new TextRun({ text: b.title, bold: true, size: 34, color: DARK })] }), new TableOfContents(b.title, { hyperlink: true, headingStyleRange: '1-2' })); break;
      default: throw new Error(`Unknown block ${b.t}`);
    }
  });
  return out;
}

function cover(m) {
  const line = (label, value) => new TableRow({ children: [
    new TableCell({ borders, verticalAlign: VerticalAlign.CENTER, width: { size: 2600, type: WidthType.DXA }, shading: { fill: 'E6F2EF', type: ShadingType.CLEAR, color: 'auto' }, margins: { top: 80, bottom: 80, left: 120, right: 120 }, children: [new Paragraph({ children: [new TextRun({ text: label, bold: true, size: 19, color: DARK })] })] }),
    new TableCell({ borders, verticalAlign: VerticalAlign.CENTER, width: { size: CONTENT_W - 2600, type: WidthType.DXA }, margins: { top: 80, bottom: 80, left: 120, right: 120 }, children: [new Paragraph({ children: runs(value, { size: 19 }) })] }),
  ] });
  return [
    new Paragraph({ spacing: { before: 2400, after: 120 }, children: [new TextRun({ text: 'ezBIReport', bold: true, size: 30, color: TEAL, characterSpacing: 40 })] }),
    new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: m.title, bold: true, size: 56, color: DARK })] }),
    new Paragraph({ spacing: { after: 600 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: TEAL, space: 12 } }, children: [new TextRun({ text: m.subtitle, size: 28, color: MUTED })] }),
    new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: [2600, CONTENT_W - 2600], rows: m.rows.map(([a, b]) => line(a, b)) }),
    new Paragraph({ spacing: { before: 600 }, children: runs(m.notice, { size: 18, color: MUTED, italics: true }) }),
  ];
}

async function buildOne(lang, outDir) {
  listInstance = 0;
  const m = meta(lang);
  const doc = new Document({
    creator: 'ezBIReport team',
    title: m.title,
    description: m.subtitle,
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: INK } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 34, bold: true, color: DARK }, paragraph: { spacing: { before: 120, after: 200 }, keepNext: true, outlineLevel: 0, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: TEAL, space: 6 } } } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 27, bold: true, color: TEAL }, paragraph: { spacing: { before: 300, after: 120 }, keepNext: true, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 23, bold: true, color: DARK }, paragraph: { spacing: { before: 220, after: 100 }, keepNext: true, outlineLevel: 2 } },
      ],
    },
    numbering: { config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 280 } } } }] },
      { reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 320 } } } }] },
    ] },
    features: { updateFields: true },
    sections: [{
      properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: 1200, bottom: 1200, left: MARGIN, right: MARGIN, header: 560, footer: 560 } }, titlePage: true },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: m.header, size: 16, color: MUTED })] })] }) },
      footers: {
        default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [m.page, ' ', PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], size: 16, color: MUTED })] })] }),
        first: new Footer({ children: [new Paragraph({ children: [] })] }),
      },
      children: [...cover(m), ...render(content(lang))],
    }],
  });
  const file = path.join(outDir, `${m.fileName}.docx`);
  fs.writeFileSync(file, await Packer.toBuffer(doc));
  return file;
}

(async () => {
  const outDir = path.resolve(process.argv[2] ?? '.');
  fs.mkdirSync(outDir, { recursive: true });
  for (const lang of ['en', 'vi']) console.log(await buildOne(lang, outDir));
})().catch(error => { console.error(error); process.exit(1); });
