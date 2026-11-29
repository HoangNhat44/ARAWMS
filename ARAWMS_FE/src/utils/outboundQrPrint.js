/*
 * File: outboundQrPrint.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-065 (Tạo phiếu xuất thành phẩm) - In phiếu lệnh xuất kho thành phẩm hàng loạt cho nhân viên kho:
 * QR của lệnh (quét để mở lệnh, giống QR đơn khi đóng hàng), mã lệnh, người nhận, ghi chú của quản lý kho
 * và danh sách SKU / số lượng / vị trí kệ cần lấy.
 */
import { escapeHtml } from './warehouseFormat';

/**
 * UC-065 - Mở cửa sổ in phiếu lệnh xuất.
 * @param {{ document: object, qrImageUrl: string }} data Kết quả API QR lệnh xuất (document đã kèm items).
 * @param {Window|null} tab Cửa sổ đã mở sẵn lúc người dùng bấm (tránh trình duyệt chặn popup sau khi chờ API).
 */
export function printOutboundQr({ document, qrImageUrl }, tab = null) {
  const target = tab || window.open('', '_blank');
  if (!target) throw new Error('Trình duyệt đã chặn cửa sổ in. Hãy cho phép mở cửa sổ mới rồi thử lại.');
  const rows = (document.items || []).map((item, index) => `<tr>
    <td>${index + 1}</td>
    <td><strong>${escapeHtml(item.skuCode)}</strong><br><small>${escapeHtml(item.productName || item.productCode || '')}${item.color ? ` · ${escapeHtml(item.color)}` : ''}${item.size ? ` · ${escapeHtml(item.size)}` : ''}</small></td>
    <td class="num">${Number(item.quantity || 0)}</td>
    <td>${escapeHtml(item.location?.locationCode || 'Khu vực thành phẩm')}</td>
  </tr>`).join('');
  const createdAt = document.createdAt ? new Date(document.createdAt).toLocaleString('vi-VN') : '';
  target.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<title>Lệnh xuất ${escapeHtml(document.documentCode)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #111; margin: 24px; }
  .head { display: flex; gap: 24px; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; }
  .head img { width: 150px; height: 150px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .code { font-size: 26px; font-weight: 700; letter-spacing: 1px; margin: 4px 0 8px; }
  .meta { font-size: 13px; line-height: 1.6; }
  .note { margin: 12px 0; padding: 10px 12px; border: 1px dashed #555; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #333; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #eee; }
  .num { text-align: right; }
  .hint { margin-top: 12px; font-size: 12px; color: #444; }
  @media print { body { margin: 8mm; } }
</style></head><body>
<div class="head">
  <img src="${qrImageUrl}" alt="QR lệnh xuất">
  <div>
    <h1>LỆNH XUẤT KHO THÀNH PHẨM</h1>
    <div class="code">${escapeHtml(document.documentCode)}</div>
    <div class="meta">
      Người nhận / mục đích: <strong>${escapeHtml(document.recipient || '—')}</strong><br>
      Tổng số lượng: <strong>${Number(document.totalQuantity || 0)}</strong> chiếc · ${(document.items || []).length} SKU<br>
      Ngày lập: ${escapeHtml(createdAt)}
    </div>
  </div>
</div>
<div class="note"><strong>Ghi chú của quản lý kho:</strong> ${escapeHtml(document.note || 'Không có')}</div>
<table><thead><tr><th>STT</th><th>SKU / Sản phẩm</th><th class="num">Số lượng</th><th>Vị trí kệ</th></tr></thead>
<tbody>${rows}</tbody></table>
<p class="hint">Nhân viên kho: quét QR trên phiếu này để mở lệnh, sau đó quét barcode trên từng chiếc thuộc lệnh rồi xác nhận xuất kho.</p>
<script>window.onload = () => { window.print(); };</script>
</body></html>`);
  target.document.close();
}
