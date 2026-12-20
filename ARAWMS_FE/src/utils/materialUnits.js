export const MATERIAL_UNIT_OPTIONS = [
  { value: 'METER', label: 'Mét', shortLabel: 'mét' },
  { value: 'KG', label: 'Kilogram (kg)', shortLabel: 'kg' },
  { value: 'PIECE', label: 'Cái / Chiếc', shortLabel: 'cái' },
  { value: 'SPOOL', label: 'Cuộn / Ống chỉ', shortLabel: 'cuộn chỉ' },
  { value: 'CONE', label: 'Ống chỉ lớn', shortLabel: 'ống chỉ' },
  { value: 'BOX', label: 'Hộp / Thùng', shortLabel: 'hộp' },
  { value: 'ROLL', label: 'Cây vải / Cuộn', shortLabel: 'cuộn' },
  { value: 'YARD', label: 'Thước vải (yd)', shortLabel: 'thước vải' },
  { value: 'SET', label: 'Bộ', shortLabel: 'bộ' },
  { value: 'PACK', label: 'Gói', shortLabel: 'gói' },
  { value: 'BAG', label: 'Túi / Bịch', shortLabel: 'túi' },
  { value: 'GRAM', label: 'Gram (g)', shortLabel: 'g' },
  { value: 'TON', label: 'Tấn', shortLabel: 'tấn' },
  { value: 'PAIR', label: 'Đôi / Cặp', shortLabel: 'đôi' },
];

const MATERIAL_UNIT_LABEL_MAP = {
  METER: 'Mét',
  METERS: 'Mét',
  MET: 'Mét',
  M: 'Mét',
  'MÉT': 'Mét',
  KG: 'Kg',
  KILOGRAM: 'Kg',
  PIECE: 'Cái',
  PIECES: 'Cái',
  PCS: 'Cái',
  PC: 'Cái',
  CAI: 'Cái',
  'CÁI': 'Cái',
  SPOOL: 'Cuộn chỉ',
  CONE: 'Ống chỉ',
  ROLL: 'Cuộn',
  BOX: 'Hộp',
  YARD: 'Thước vải',
  YD: 'Thước vải',
  SET: 'Bộ',
  PACK: 'Gói',
  BAG: 'Túi',
  GRAM: 'Gram',
  TON: 'Tấn',
  PAIR: 'Đôi',
};

export const formatMaterialUnit = (unit, fallback = '') => {
  const raw = String(unit || '').trim();
  if (!raw) return fallback;
  return MATERIAL_UNIT_LABEL_MAP[raw.toUpperCase()] || raw;
};

export const isFractionalMaterialUnit = (unit) => ['METER', 'MET', 'M', 'KG', 'YARD', 'GRAM', 'TON']
  .includes(String(unit || '').trim().toUpperCase());

/**
 * Tên đơn vị hiển thị tiếng Việt cho người dùng. Mét luôn ghi rõ là "mét" (kể cả dữ liệu cũ lưu "M" / "MET");
 * các đơn vị khác dùng tên tiếng Việt ngắn gọn, đơn vị tự đặt thì giữ nguyên như đã nhập.
 */
export const materialUnitLabel = (unit) => {
  const code = String(unit || '').trim().toLocaleUpperCase('vi-VN');
  if (!code) return '';
  if (['METER', 'METERS', 'METRE', 'M', 'MET', 'MÉT'].includes(code)) return 'mét';
  const found = MATERIAL_UNIT_OPTIONS.find((option) => option.value === code);
  if (found) return found.shortLabel;
  const mapped = MATERIAL_UNIT_LABEL_MAP[code];
  if (mapped) return mapped.toLocaleLowerCase('vi-VN');
  return String(unit).trim();
};
