import { createRequire } from 'node:module';
import { openSync } from 'fontkit';
import PDFDocument from 'pdfkit';
import type { exportValidatedReport } from '@stelia/contracts/report';
import { AppError } from '../api/errors.js';

const resolve = createRequire(import.meta.url).resolve;
const regular = resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const bold = resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');
const font = openSync(regular);
const ink = '#132544';
const blue = '#1657c7';

// Receives only the reviewed, printable fields. No audio, notes or raw transcript.
export function renderReport(report: ReturnType<typeof exportValidatedReport>) {
  // Do not silently drop unsupported symbols or replace part of a name with boxes.
  const text = (value: string) => {
    const normalized = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
    for (const char of normalized) {
      if (char !== '\n' && (!('hasGlyphForCodePoint' in font) || !font.hasGlyphForCodePoint(char.codePointAt(0)!))) {
        throw new AppError(422, 'UNSUPPORTED_GLYPH', 'Le PDF ne peut pas représenter tous les caractères. Utilisez l’impression et vérifiez le résultat.');
      }
    }
    return normalized;
  };
  const header = report.header.map(text);
  const sections = report.sections.map(section => ({ ...section, lines:section.lines.map(text) }));
  const pdf = new PDFDocument({
    size:'A4', margins:{ top:58, bottom:65, left:50, right:50 },
    info:{ Title:report.title, Creator:'Stelia' }, autoFirstPage:false,
  });
  const result = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on('data', chunk => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  let page = 0;
  pdf.on('pageAdded', () => {
    if (++page > 100) throw new AppError(422, 'LONG_PDF', 'Document trop long. Utilisez l’impression.');
    const { width, height } = pdf.page;
    pdf.font(regular).fontSize(9).fillColor('#52637c')
      .text('Stelia    /    Document confidentiel', 50, height - 42, { lineBreak:false })
      .text('Page ' + page, width - 94, height - 42, { lineBreak:false })
      .moveTo(50, height - 52).lineTo(width - 50, height - 52).strokeColor('#ccd7ea').stroke();
    pdf.x = 50;
    pdf.y = 58;
    pdf.fontSize(10.5).fillColor(ink);
  });
  pdf.addPage();
  pdf.font(bold).fillColor(ink).fontSize(21).text(report.title).moveDown(0.65);
  pdf.font(regular).fontSize(10.5);
  for (const line of header) pdf.text(line, { lineGap:3 });
  for (const section of sections) {
    if (pdf.y > pdf.page.height - 155) pdf.addPage();
    pdf.moveDown(1.2).font(bold).fontSize(13).fillColor(blue).text(section.label).moveDown(0.4);
    pdf.font(regular).fontSize(10.5).fillColor(ink);
    for (const line of section.lines) pdf.text(line, { lineGap:3, paragraphGap:5 });
  }
  pdf.end();
  return result;
}
