// UC-009 - Trang mặc định sau khi đăng nhập theo vai trò; quản lý kho và nhân viên kho vào trang Tổng quan (dashboard)
export const ROLE_HOME = new Map([
  ['OWNER', '/owner/dashboard'],
  ['WAREHOUSE_MANAGER', '/warehouse/dashboard'],
  ['GARMENT_TECHNICIAN', '/garment/dashboard'],
  ['WAREHOUSE_STAFF', '/warehouse/staff/dashboard'],
  ['SELLER', '/seller/chat'],
  ['WAREHOUSE_ACCOUNTANT', '/accountant'],
]);

export const getRoleHome = (roleCode) => ROLE_HOME.get(roleCode) ?? '/account';

export function getLoginDestination(roleCode, returnTo) {
  if (!returnTo || (returnTo.role && returnTo.role !== roleCode)) return getRoleHome(roleCode);
  const { pathname, search, hash } = returnTo;
  if (typeof pathname !== 'string' || !/^\/(?![\/\\])/.test(pathname)) return getRoleHome(roleCode);
  return { pathname, search, hash };
}
