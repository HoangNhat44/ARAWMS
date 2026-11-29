/*
 * File: pageLayout.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: Khung căn lề chung cho các trang khu vực kho, lấy theo trang Lệnh nhập thành phẩm (/warehouse/technical-inbound).
 * Lề theo tỷ lệ chiều rộng màn hình để màn hình nhỏ không bị vỡ nội dung:
 *  - lề = 2% chiều rộng màn hình (2vw), nhỏ nhất 12px (0.75rem), lớn nhất 24px (1.5rem như trang chuẩn);
 *  - nội dung rộng 100% vùng hiển thị, tối đa 1440px, căn giữa.
 */
export const PAGE_CONTAINER_STYLE = {
  padding: 'clamp(0.75rem, 2vw, 1.5rem)',
  maxWidth: '1440px',
  margin: '0 auto',
  width: '100%',
  boxSizing: 'border-box',
};
