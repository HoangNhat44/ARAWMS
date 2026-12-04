/*
 * File: enums.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Description: Defines shared domain status and role values.
 */
/**
 * CENTRALIZED ENUMS FOR ARAWMS
 */

export const ROLES = [
  'OWNER',
  'WAREHOUSE_MANAGER',
  'GARMENT_TECHNICIAN',
  'WAREHOUSE_STAFF',
  'SELLER',
  'WAREHOUSE_ACCOUNTANT',
];

export const ROLE_LABELS = {
  OWNER: 'Chủ cửa hàng',
  WAREHOUSE_MANAGER: 'Quản lý kho',
  GARMENT_TECHNICIAN: 'Kỹ thuật xưởng',
  WAREHOUSE_STAFF: 'Nhân viên kho',
  SELLER: 'Nhân viên bán hàng',
  WAREHOUSE_ACCOUNTANT: 'Kế toán kho',
};

export const WAREHOUSE_TYPES = [
  'RAW_MATERIAL',
  'FINISHED_GOODS',
  'DEFECT_QUARANTINE',
];

export const FABRIC_ROLL_STATUS = [
  'PENDING_QC',
  'QC_PASSED',
  'IN_STOCK',
  'ISSUED_FOR_CUTTING',
  'REMNANT_RETURNED',
  'DEPLETED',
  'DEFECTIVE',
  'RETURNED_TO_SUPPLIER',
];

export const CONTRACT_STATUS = [
  'DRAFT_FRAMEWORK',
  'ACTIVE',
  'DEVIATION_FLAGGED',
  'SUPERSEDED',
  'COMPLETED',
  'TERMINATED',
  'CANCELLED',
];

export const PLAN_STATUS = [
  'SCHEDULED',
  'IN_INSPECTION',
  'VERIFIED_MATCHED',
  'DEVIATION_REPORTED',
  'RESOLVED_SUPERSEDED',
  'CANCELLED',
];

export const TICKET_STATUS = [
  'DRAFT',
  'WAITING_QC',
  'READY_TO_CONFIRM',
  'QC_PASSED',
  'QC_FAILED',
  'WAITING_SCAN',
  'IN_PROGRESS',
  'WAITING_PICKING',
  'PICKING',
  'WAITING_DISCREPANCY',
  'WAITING_RECEIPT',
  'PARTIALLY_RECEIVED',
  'DISCREPANCY_REPORTED',
  // UC-047, UC-050, UC-051 - Phiếu xuất cắt may đã bàn giao nguyên cây, chờ kỹ thuật chốt vải thừa từng cây
  // (phế liệu dưới ngưỡng hoặc phiếu nhập lại vải thừa từ ngưỡng trở lên) rồi mới hoàn tất
  'WAITING_REMNANT_RETURN',
  'COMPLETED',
  'CANCELLED',
];

export const ORDER_STATUS = [
  'PENDING',
  'CONFIRMED_RESERVED',
  'PICKING',
  'PACKED',
  'HANDED_OVER_CARRIER',
  'CARRIER_PICKED_UP',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
  'RETURN_REQUESTED',
  'EXCHANGE_REQUESTED',
  'RETURNED',
  'RETURN_COMPLETED',
  'PARTIALLY_RETURNED',
  'RETURN_FAILED',
];

/**
 * Nhãn hiển thị tiếng Việt cho trạng thái đơn hàng (dùng cho thông báo lỗi / tin nhắn).
 * Không dùng tên tiếng Anh trong ngoặc để hiển thị cho người dùng.
 */
export const ORDER_STATUS_LABELS = {
  PENDING: 'Chờ xác nhận',
  CONFIRMED_RESERVED: 'Đã xác nhận, đã giữ hàng',
  PICKING: 'Đang soạn hàng',
  PACKED: 'Đã đóng hàng, chờ bàn giao',
  HANDED_OVER_CARRIER: 'Đã bàn giao cho bên vận chuyển',
  CARRIER_PICKED_UP: 'Đã lấy hàng',
  DELIVERED: 'Đã giao thành công',
  COMPLETED: 'Hoàn thành tại quầy',
  CANCELLED: 'Đã hủy',
  RETURN_REQUESTED: 'Khách yêu cầu trả hàng',
  EXCHANGE_REQUESTED: 'Đang đổi hàng',
  RETURNED: 'Đã hoàn về kho',
  RETURN_COMPLETED: 'Đã hoàn – Đạt kiểm định',
  PARTIALLY_RETURNED: 'Đã hoàn – Đạt một phần',
  RETURN_FAILED: 'Đã hoàn – Không đạt',
};

/** Lấy nhãn tiếng Việt của trạng thái đơn hàng */
export const getOrderStatusLabel = (status) => ORDER_STATUS_LABELS[status] || status || '';

export const RECONCILIATION_STATUS = [
  'UNRECONCILED',
  'MATCHED',
  'RED_FLAG_DISCREPANCY',
  'DISPUTING',
  'RESOLVED',
];

export const ALERT_TYPES = [
  'MATERIAL_SHORTAGE_FOR_CUTTING',
  'LOW_SAFETY_STOCK',
  'FIFO_AGING_EXCEEDED',
  'SUPPLIER_PLAN_DEVIATION',
  'COD_RED_FLAG',
];

export const VOUCHER_STATUS = [
  'DRAFT',
  'CONFIRMED',
  'PAID',
  'CANCELLED',
];

export const PAYMENT_EXPENSE_CATEGORIES = [
  'SUPPLIER_PAYMENT',
  'CUSTOMER_REFUND',
  'SHIPPING_COST',
  'PRODUCTION_COST',
  'OPERATING_EXPENSE',
  'OTHER_EXPENSE',
  // Legacy backward compatibility
  'SUPPLIER_DEPOSIT',
  'SUPPLIER_INSTALLMENT',
  'CUSTOMER_RETURN_REFUND',
  'CARRIER_COD_PAYOUT',
  'SURCHARGE_REVENUE',
  'CARRIER_DISPUTE_COMPENSATION',
  'OPERATIONAL_EXPENSE',
];

export default {
  ROLES,
  WAREHOUSE_TYPES,
  FABRIC_ROLL_STATUS,
  CONTRACT_STATUS,
  PLAN_STATUS,
  TICKET_STATUS,
  ORDER_STATUS,
  RECONCILIATION_STATUS,
  ALERT_TYPES,
  VOUCHER_STATUS,
  PAYMENT_EXPENSE_CATEGORIES,
};
