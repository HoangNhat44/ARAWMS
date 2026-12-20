/*
 * File: layoutPermission.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: Phân quyền cho sơ đồ kho, tem vị trí và kế hoạch phân bổ.
 * Chỉ Chủ cửa hàng và Quản lý kho được đi qua; quyền WAREHOUSE_LAYOUT của vai trò có thể giới hạn thêm.
 */
import Role from '../../../models/Role.model.js';
import { sendError } from '../../../common/utils/responseHandler.js';

/** Danh sách quyền gửi cho trang sơ đồ kho để ẩn các thao tác người dùng không được làm. */
export const LAYOUT_CAPABILITIES = [
  'warehouse.layout.edit', 'warehouse.layout.publish', 'warehouse.location.barcode.print',
  'warehouse.location.barcode.rotate', 'warehouse.putaway.plan.view',
  'warehouse.putaway.plan.create', 'warehouse.putaway.plan.modify',
];

/** Ánh xạ tên quyền sang hành động của Role cấp quyền đó. */
const roleAction = (name) => name.endsWith('.view') ? 'VIEW'
  : name.endsWith('.publish') || name.endsWith('.rotate') ? 'APPROVE'
  : name.endsWith('.print') ? 'EXPORT'
  : name.endsWith('.create') ? 'CREATE' : 'UPDATE';

/** Không có quyền giới hạn thì áp dụng quyền mặc định của Quản lý kho. */
export const roleAllows = (scoped, name) => !scoped?.length || scoped.some((item) =>
  (item.subFeature === name || item.subFeature === '*') && item.allowedActions?.includes(roleAction(name)));

/** Yêu cầu quyền sơ đồ kho theo tên và giữ quyền giới hạn trên request. */
export const layoutPermission = (name) => async (req, res, next) => {
  try {
    if (!req.user.roles?.some((role) => ['OWNER', 'WAREHOUSE_MANAGER'].includes(role))) {
      return sendError(res, 'Không có quyền cấu hình kho', { code: 'FORBIDDEN' }, 403);
    }
    // Khi gọi URL trực tiếp không có vai trò được lưu, vẫn giữ nguyên các quyền sơ đồ kho.
    const role = req.user.roleId ? await Role.findById(req.user.roleId).select('permissions').lean() : null;
    const scoped = role?.permissions?.filter((item) => item.majorFeature === 'WAREHOUSE_LAYOUT');
    if (!roleAllows(scoped, name)) return sendError(res, 'Thiếu quyền thao tác sơ đồ kho', { code: 'FORBIDDEN' }, 403);
    req.layoutRolePermissions = scoped;
    // Hệ thống có một kho thành phẩm logic; warehouseIds chứa
    // từng vị trí nên không thể giới hạn sơ đồ trước khi có ô đầu tiên.
    next();
  } catch (error) { next(error); }
};

/** Quyền xếp hàng: quét thực tế dành cho Nhân viên kho, xem xét dành cho Chủ cửa hàng và Quản lý kho. */
export const putawayRole = (...allowed) => (req, res, next) => (allowed.some((item) => req.user.roles?.includes(item))
  ? next() : sendError(res, 'Không có quyền thao tác xếp hàng', { code: 'FORBIDDEN' }, 403));
