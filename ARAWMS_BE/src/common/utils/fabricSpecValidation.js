/*
 * File: fabricSpecValidation.js
 * Description: Unified validation for fabric width (cm) and fabric weight (GSM)
 *              across RawMaterial CRUD, supplier receipts, and supplier contracts.
 */

export const FABRIC_WIDTH_CM_MIN = 10;
export const FABRIC_WIDTH_CM_MAX = 400;
export const FABRIC_GSM_MIN = 10;
export const FABRIC_GSM_MAX = 1200;

/**
 * Validate fabric width (cm).
 * Allowed range: 10 - 400 cm when provided.
 */
export const validateFabricWidthCm = (
  value,
  { allowEmpty = true, allowZero = false, label = 'Khổ vải (cm)' } = {}
) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return allowEmpty ? null : `Vui lòng nhập ${label} (từ ${FABRIC_WIDTH_CM_MIN} đến ${FABRIC_WIDTH_CM_MAX} cm).`;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return `${label} phải là số hợp lệ (từ ${FABRIC_WIDTH_CM_MIN} đến ${FABRIC_WIDTH_CM_MAX} cm).`;
  }
  if (allowZero && num === 0) return null;
  if (num < FABRIC_WIDTH_CM_MIN || num > FABRIC_WIDTH_CM_MAX) {
    return `${label} phải từ ${FABRIC_WIDTH_CM_MIN} đến ${FABRIC_WIDTH_CM_MAX} cm.`;
  }
  return null;
};

/**
 * Validate fabric weight (GSM - g/m²).
 * Allowed range: 10 - 1200 g/m² when provided.
 */
export const validateFabricGsm = (
  value,
  { allowEmpty = true, allowZero = false, label = 'Định lượng vải (g/m²)' } = {}
) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return allowEmpty ? null : `Vui lòng nhập ${label} (từ ${FABRIC_GSM_MIN} đến ${FABRIC_GSM_MAX} g/m²).`;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return `${label} phải là số hợp lệ (từ ${FABRIC_GSM_MIN} đến ${FABRIC_GSM_MAX} g/m²).`;
  }
  if (allowZero && num === 0) return null;
  if (num < FABRIC_GSM_MIN || num > FABRIC_GSM_MAX) {
    return `${label} phải từ ${FABRIC_GSM_MIN} đến ${FABRIC_GSM_MAX} g/m².`;
  }
  return null;
};
