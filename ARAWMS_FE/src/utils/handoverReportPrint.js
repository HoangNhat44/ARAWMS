/*
 * File: handoverReportPrint.js
 * Author: Duy Anh
 * Date: 2026-11-28
 * Mô tả: UC-096 (Export Parcel Handover) - In "Biên bản giao nhận hàng hóa" cho các đơn đã bàn giao cho đơn vị vận chuyển,
 * theo mẫu biên bản giao nhận của Shopee: STT, mã đơn, người nhận (che bớt), tiền thu hộ, ship, ghi chú.
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Toàn bộ file này được thêm mới cho chức năng in biên bản bàn giao cho đơn vị vận chuyển.
 */
import { escapeHtml } from './warehouseFormat';

// UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Định dạng số tiền kiểu Việt Nam, ví dụ 1.109.800 ₫
const money = (value) => `${Number(value || 0).toLocaleString('vi-VN')} ₫`;
// UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Thêm số 0 phía trước cho ngày / tháng / giờ một chữ số (5 → 05)
const pad = (value) => String(value).padStart(2, '0');

/** UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Che SĐT người nhận, chỉ giữ số đầu và 2 số cuối: "0912345655" → "0****55". */
const maskPhone = (phone) => {
  const text = String(phone || '').replace(/\s/g, '');
  return text.length > 3 ? `${text[0]}****${text.slice(-2)}` : text;
};

/** UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Che tên người nhận, chỉ giữ ký tự đầu và cuối: "Trần Văn Long" → "T******g". */
const maskName = (name) => {
  const text = String(name || '').trim();
  return text.length > 1 ? `${text[0]}******${text.at(-1)}` : text;
};

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Che địa chỉ người nhận: ẩn phần đầu, chỉ giữ khoảng 40% phần cuối
 * (tối đa 40 ký tự), ví dụ "******Lương Bằng". Địa chỉ trống thì in "******".
 */
const maskAddress = (address) => {
  const text = String(address || '').trim();
  if (!text) return '******';
  const keep = Math.min(40, Math.ceil(text.length * 0.4));
  return `******${text.slice(-keep)}`;
};

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Ghép nội dung cột "Người nhận" theo dạng "SĐT - Tên - Địa chỉ".
 * masked = true thì che bớt cả ba phần; false thì in đầy đủ thông tin.
 */
const recipientText = (recipient = {}, masked) => (masked
  ? [maskPhone(recipient.phone), maskName(recipient.name), maskAddress(recipient.address)]
  : [recipient.phone || '', recipient.name || '', recipient.address || '']).join(' - ');

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Tạo mã (ID) biên bản theo thời điểm in: BBGN-năm tháng ngày-giờ phút giây,
 * ví dụ BBGN-20261128-143005. Mã này chưa được lưu vào DB.
 */
export const handoverReportId = (date = new Date()) =>
  `BBGN-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

/**
 * UC-096 - [IN BIÊN BẢN BÀN GIAO ĐVVC] Hàm chính: dựng trang HTML "Biên bản giao nhận hàng hóa" và ghi vào cửa sổ mới
 * để người dùng in hoặc lưu PDF (khổ A4).
 * Các bước xử lý:
 *  1. Tính tổng tiền thu hộ (COD) của các đơn được chọn.
 *  2. Tạo từng dòng bảng: STT, mã đơn, người nhận (che bớt nếu masked), tiền thu hộ; cột Ship và Ghi chú để trống để ghi tay.
 *  3. Điền thông tin đại diện bên giao / bên nhận; ô nào trống thì in chữ mặc định như mẫu ("Chưa có địa chỉ"...).
 *  4. Ghi phần tổng số đơn, tổng tiền hàng, lời cam kết và chỗ ký của hai bên.
 * Mọi dữ liệu đều được escape HTML để tránh chèn mã độc vào trang in.
 * @param {object} report { orders, senderName, senderAddress, receiverName, receiverAddress, masked, reportId }
 * @param {Window} tab Cửa sổ đã mở sẵn (mở trong sự kiện click để không bị trình duyệt chặn popup).
 */
export const printHandoverReport = (report, tab = window.open('', '_blank')) => {
  if (!tab) throw new Error('Trình duyệt đang chặn cửa sổ in biên bản');
  const now = new Date();
  const { orders = [], masked = true } = report;
  // UC-096 - Tổng tiền hàng = tổng tiền thu hộ (COD) của các đơn trong biên bản
  const total = orders.reduce((sum, order) => sum + Number(order.codAmount || 0), 0);
  // UC-096 - Lấy giá trị đã nhập, nếu trống thì dùng chữ mặc định; luôn escape HTML
  const or = (value, fallback) => escapeHtml(String(value || '').trim() || fallback);
  // UC-096 - Mỗi đơn là một dòng của bảng chi tiết
  const rows = orders.map((order, index) => `<tr>
      <td>${index + 1}</td>
      <td class="code">${escapeHtml(order.orderCode)}</td>
      <td>${escapeHtml(recipientText(order.recipient, masked))}</td>
      <td class="money">${money(order.codAmount)}</td>
      <td></td><td></td>
    </tr>`).join('');

  tab.document.write(`<!doctype html><html lang="vi"><meta charset="utf-8">
<title>Biên bản giao nhận hàng hóa ${escapeHtml(report.reportId || handoverReportId(now))}</title>
<style>
  body{font-family:"Times New Roman",Times,serif;font-size:15px;color:#000;margin:24px auto;max-width:780px}
  h1{text-align:center;font-size:26px;margin:0 0 10px}
  p{margin:6px 0}.block{margin:14px 0}
  table{width:100%;border-collapse:collapse;margin:16px 0}
  th{font-weight:bold;text-align:left;padding:6px 6px;vertical-align:bottom}
  td{padding:6px 6px;vertical-align:top}
  tr{break-inside:avoid}thead{display:table-header-group}
  th:nth-child(1),td:nth-child(1){width:34px}
  .code{white-space:nowrap}.money{white-space:nowrap;text-align:right}
  th:nth-child(4){text-align:right}
  .sign{display:grid;grid-template-columns:1fr 1fr;text-align:center;margin-top:48px;break-inside:avoid}
  .sign small{display:block;font-style:italic;margin-top:4px}
  .toolbar{margin-bottom:16px}
  @media print{.toolbar{display:none}body{margin:0 auto}@page{size:A4;margin:15mm}}
</style>
<div class="toolbar"><button onclick="print()">In biên bản / Lưu PDF</button></div>
<h1>Biên bản giao nhận hàng hóa</h1>
<p>ID: ${escapeHtml(report.reportId || handoverReportId(now))}</p>
<p>Hôm nay, ngày ${pad(now.getDate())}, tháng ${pad(now.getMonth() + 1)}, năm ${now.getFullYear()}, chúng tôi gồm có:</p>
<div class="block">
  <p><strong>ĐẠI DIỆN BÊN GIAO</strong> Người đại diện: ${or(report.senderName, 'Chưa có tên người giao hàng')}</p>
  <p>Địa chỉ: ${or(report.senderAddress, 'Chưa có địa chỉ')}</p>
</div>
<div class="block">
  <p><strong>ĐẠI DIỆN BÊN NHẬN</strong> Người đại diện: ${or(report.receiverName, 'Chưa có tên người nhận hàng')}</p>
  <p>Địa chỉ: ${or(report.receiverAddress, 'Chưa có địa chỉ')}</p>
</div>
<p>Bên bán bàn giao cho bên nhận đơn hàng chi tiết như sau:</p>
<table>
  <thead><tr><th>STT</th><th>Mã đơn hàng</th><th>Người nhận</th><th>Tiền thu hộ</th><th>Ship</th><th>Ghi chú</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<p>Tổng số đơn: ${orders.length}</p>
<p>Tổng tiền hàng: ${money(total)}</p>
<p>Bên giao đã bàn giao cho bên nhận đầy đủ số lượng hàng chi tiết như trên, bên nhận đã nhận và đồng ý ký vào biên bản này.</p>
<p>Biên bản được lập thành 2 bản, mỗi bên giữ 1 bản và có giá trị pháp lý như nhau.</p>
<div class="sign">
  <div><strong>ĐẠI DIỆN BÊN GIAO</strong><small>(Ký, ghi rõ họ tên)</small></div>
  <div><strong>ĐẠI DIỆN BÊN NHẬN</strong><small>(Ký, ghi rõ họ tên)</small></div>
</div>
</html>`);
  tab.document.close();
};
