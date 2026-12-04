/**
 * Ánh xạ toàn bộ mã trạng thái vận chuyển GHN sang tiếng Việt dễ đọc.
 */
export const GHN_STATUS_LABELS = {
  ready_to_pick: 'Chờ lấy hàng',
  picking: 'Đang lấy hàng',
  cancel: 'Đã hủy vận đơn',
  money_collect_picking: 'Đang tương tác người gửi',
  picked: 'Đã lấy hàng',
  storing: 'Đang lưu kho GHN',
  transporting: 'Đang trung chuyển',
  sorting: 'Đang phân loại',
  delivering: 'Đang giao hàng',
  money_collect_delivering: 'Đang giao & thu hộ',
  delivered: 'Giao thành công',
  delivery_fail: 'Giao thất bại',
  waiting_to_return: 'Chờ chuyển hoàn',
  return: 'Đang chuyển hoàn',
  return_transporting: 'Trung chuyển hàng hoàn',
  return_sorting: 'Phân loại hàng hoàn',
  returning: 'Đang hoàn về kho',
  return_fail: 'Hoàn hàng thất bại',
  returned: 'Đã hoàn về kho',
  exception: 'Ngoại lệ vận chuyển',
  damage: 'Hàng hư hỏng',
  lost: 'Thất lạc',
};

export const getGhnStatusLabel = (status, fallbackName = '') => {
  const key = String(status || '').trim().toLowerCase();
  if (key && GHN_STATUS_LABELS[key]) {
    return GHN_STATUS_LABELS[key];
  }
  if (fallbackName && String(fallbackName).trim()) {
    return String(fallbackName).trim();
  }
  return status || '';
};

export default getGhnStatusLabel;
