/*
 * File: barcodePrint.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Description: Generates printable Code 128 product barcodes.
 */
import { Code128Reader } from '@zxing/library';

/** Encodes an uppercase unit barcode as a printable Code 128 SVG. */
export const code128Svg = (value) => {
  if (!/^[A-Z0-9_-]{3,128}$/.test(value)) throw new Error('Barcode không hợp lệ');
  const patterns = Code128Reader.CODE_PATTERNS;
  const codes = [104, ...Array.from(value, (char) => char.charCodeAt(0) - 32)];
  // Code 128 weights each data symbol by its one-based position after the start code.
  const checksum = codes.reduce((sum, code, index) => sum + (index === 0 ? code : code * index), 0) % 103;
  codes.push(checksum, 106);
  const runs = codes.flatMap((code) => Array.from(patterns[code]));
  let x = 24;
  const bars = runs.map((run, index) => {
    const bar = index % 2 === 0 ? `<rect x="${x}" y="12" width="${run * 2}" height="78"/>` : '';
    x += run * 2;
    return bar;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${x + 24}" height="116" viewBox="0 0 ${x + 24} 116"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars}</g><text x="50%" y="108" text-anchor="middle" font-family="Arial" font-size="14">${value}</text></svg>`;
};

/** Uses the image rendered by the backend from the stored barcode; anything else (such as an old
 * Cloudinary link in an offline cache) is ignored and the label is drawn locally from the barcode. */
export const labelImage = (label) => (typeof label.imageUrl === 'string'
  && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(label.imageUrl)
  ? `<img src="${label.imageUrl}" alt=""/>` : code128Svg(label.barcode));

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/** Opens a print page containing one label for each received physical unit. */
export const printBarcodes = (barcodes, tab = window.open('', '_blank'), title = 'Tem barcode thành phẩm') => {
  if (!tab) throw new Error('Trình duyệt đang chặn cửa sổ in tem');
  const labels = barcodes.map((barcode) => `<article>${code128Svg(barcode)}</article>`).join('');
  tab.document.write(`<!doctype html><html lang="vi"><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:Arial;margin:16px}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}article{border:1px solid #bbb;padding:8px;break-inside:avoid;overflow:hidden}svg{display:block;width:100%;height:auto}button{margin-bottom:12px}@media print{button{display:none}body{margin:0}}</style><button onclick="print()">In tem</button><main>${labels}</main></html>`);
  tab.document.close();
};
