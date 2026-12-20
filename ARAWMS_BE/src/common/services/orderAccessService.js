/*
 * File: orderAccessService.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Description: Checks order visibility, QR issuance, and packing access.
 */
import { hasWholeWarehouseAccess } from './warehouseAccess.js';

const hasRole = (user, role) => user.roles?.includes(role);
const canManageOrders = (user) => hasRole(user, 'OWNER') || hasRole(user, 'ADMIN');
const isAssignedSeller = (user, order) => (hasRole(user, 'SELLER') || hasRole(user, 'SALES')) &&
  String(order.sellerId) === String(user._id);

/** Allows warehouse users to view orders tied only to assigned locations. */
export const canViewOrder = (user, order) => {
  if (canManageOrders(user) || isAssignedSeller(user, order)) return true;
  // The finished-goods store is one shared warehouse (same rule as putaway): per-account
  // warehouseIds go stale when new bins are published, so they must not hide or block orders.
  if (hasRole(user, 'WAREHOUSE_STAFF') || hasRole(user, 'WAREHOUSE_MANAGER')) return hasWholeWarehouseAccess(user);
  return false;
};

/** Requires a warehouse staff member and complete FIFO batch allocations. */
export const canPackOrder = (user, order) => {
  if (!hasRole(user, 'WAREHOUSE_STAFF')) return false;
  return order.items?.length > 0 && order.items.every((item) =>
    item.fifoPickList?.length > 0 &&
    item.fifoPickList.every((pick) => pick.batchId && pick.locationId && pick.allocatedQty > 0) &&
    item.fifoPickList.reduce((total, pick) => total + pick.allocatedQty, 0) === (item.orderedQty ?? item.quantity)
  ) && canViewOrder(user, order);
};

/** A line is ready when its FIFO picks are complete, or when it has none yet: the packing
 * station allocates those from shelved stock when the order QR is scanned (allocateMissingFifoPicks).
 */
const lineReadyForPacking = (item) => !item.fifoPickList?.length ||
  item.fifoPickList.every((pick) => pick.batchId && pick.locationId && pick.allocatedQty > 0) &&
  item.fifoPickList.reduce((total, pick) => total + pick.allocatedQty, 0) === (item.orderedQty ?? item.quantity);

/**
 * UC-092, UC-093 - Đơn đã có mã vận đơn của đơn vị vận chuyển (GHN trả về) chưa.
 * Đơn bán tại quầy (POS_DIRECT) giao ngay cho khách nên không cần vận đơn; mọi đơn giao hàng khác phải có
 * warehouseFulfillment.waybillCode thì mới được đóng hàng và in barcode vận đơn trên tem.
 */
export const hasCarrierWaybill = (order) => order?.orderType === 'POS_DIRECT' ||
  Boolean(String(order?.warehouseFulfillment?.waybillCode || '').trim());

/**
 * UC-091 - Ai được tạo / lấy tem (QR) của đơn: đơn giao hàng phải có mã vận đơn GHN (UC-093);
 * nhân viên kho chỉ cho đơn đã đóng hoặc đã giữ hàng đủ lô / vị trí; quản lý và người bán phụ trách đơn thì được cấp.
 */
export const canIssueQr = (user, order) => {
  // UC-091, UC-093 - Chưa có mã vận đơn GHN thì không cấp tem (không chọn hàng loạt, không lấy tem trong chi tiết đơn)
  if (!hasCarrierWaybill(order)) return false;
  if (hasRole(user, 'WAREHOUSE_STAFF')) return order.status === 'PACKED'
    ? canViewOrder(user, order)
    : ['CONFIRMED_RESERVED', 'PICKING'].includes(order.status) && order.items?.length > 0 &&
      order.items.every(lineReadyForPacking) && canViewOrder(user, order);
  return canManageOrders(user) || isAssignedSeller(user, order);
};

/** Allows only the assigned seller or an administrator to confirm an order. */
export const canConfirmOrder = (user, order) => {
  return canManageOrders(user) || isAssignedSeller(user, order);
};
