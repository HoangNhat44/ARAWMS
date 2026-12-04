/** Standard stock units shared by raw-material catalog, receiving, storage and outbound flows. */
export const MATERIAL_UNIT_OPTIONS = [
  { value: 'METER', label: 'Mét' },
  { value: 'KG', label: 'Kilogram (kg)' },
  { value: 'PIECE', label: 'Cái / Chiếc (pc)' },
  { value: 'SPOOL', label: 'Cuộn / Ống chỉ (spool)' },
  { value: 'BOX', label: 'Hộp / Thùng (box)' },
  { value: 'ROLL', label: 'Cây vải / Cuộn (roll)' },
  { value: 'YARD', label: 'Yard / Thước vải (yd)' },
  { value: 'SET', label: 'Bộ (set)' },
  { value: 'PACK', label: 'Gói (pack)' },
  { value: 'GRAM', label: 'Gram (g)' },
  { value: 'TON', label: 'Tấn (ton)' },
  { value: 'PAIR', label: 'Đôi / Cặp (pair)' },
];

const standardCodes = new Set(MATERIAL_UNIT_OPTIONS.map(({ value }) => value));
const customUnitPattern = /^[\p{L}\p{N}][\p{L}\p{N} /._()-]{0,23}$/u;

const METER_ALIASES = new Set(['METER', 'METERS', 'METRE', 'M', 'MET', 'MÉT']);

export function normalizeMaterialUnit(value) {
  const normalized = String(value || '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('vi-VN');
  return METER_ALIASES.has(normalized) ? 'METER' : normalized;
}

export function isValidMaterialUnit(value) {
  const normalized = normalizeMaterialUnit(value);
  return standardCodes.has(normalized) || customUnitPattern.test(normalized);
}

export function isValidMaterialUnitForType(value, materialType) {
  const normalized = normalizeMaterialUnit(value);
  // Vải (FABRIC) bắt buộc tính theo Mét (METER); phụ liệu dùng đơn vị chuẩn hoặc đơn vị tự đặt hợp lệ.
  return isValidMaterialUnit(normalized) && Boolean(materialType) &&
    (materialType !== 'FABRIC' || normalized === 'METER');
}

export function isFractionalMaterialUnit(value) {
  return ['METER', 'KG', 'YARD', 'GRAM', 'TON'].includes(normalizeMaterialUnit(value));
}

/** Tên đơn vị hiển thị trong thông báo: mét luôn ghi rõ là "mét", đơn vị khác giữ nguyên. */
export function materialUnitLabel(value) {
  const code = normalizeMaterialUnit(value);
  if (['METER', 'METERS', 'METRE', 'M', 'MET', 'MÉT'].includes(code)) return 'mét';
  return String(value || '').trim();
}
