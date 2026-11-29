export const MATERIAL_UNIT_OPTIONS = [
  { value: 'METER', label: 'Mét', shortLabel: 'mét' },
  { value: 'KG', label: 'Kilogram (kg)', shortLabel: 'kg' },
  { value: 'PIECE', label: 'Cái / Chiếc (pc)', shortLabel: 'pc' },
  { value: 'SPOOL', label: 'Cuộn / Ống chỉ (spool)', shortLabel: 'spool' },
  { value: 'BOX', label: 'Hộp / Thùng (box)', shortLabel: 'box' },
  { value: 'ROLL', label: 'Cây vải / Cuộn (roll)', shortLabel: 'roll' },
  { value: 'YARD', label: 'Yard / Thước vải (yd)', shortLabel: 'yd' },
  { value: 'SET', label: 'Bộ (set)', shortLabel: 'set' },
  { value: 'PACK', label: 'Gói (pack)', shortLabel: 'pack' },
  { value: 'GRAM', label: 'Gram (g)', shortLabel: 'g' },
  { value: 'TON', label: 'Tấn (ton)', shortLabel: 'ton' },
  { value: 'PAIR', label: 'Đôi / Cặp (pair)', shortLabel: 'pair' },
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
  CAI: 'Cái',
  'CÁI': 'Cái',
  SPOOL: 'Cuộn chỉ',
  ROLL: 'Cuộn',
  BOX: 'Hộp',
  YARD: 'Yard',
  SET: 'Bộ',
  PACK: 'Gói',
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
 * Tên đơn vị hiển thị cho người dùng. Mét luôn ghi rõ là "mét" (kể cả dữ liệu cũ lưu "M" / "MET");
 * các đơn vị khác dùng ký hiệu ngắn, đơn vị tự đặt thì giữ nguyên như đã nhập.
 */
export const materialUnitLabel = (unit) => {
  const code = String(unit || '').trim().toLocaleUpperCase('vi-VN');
  if (!code) return '';
  if (['METER', 'METERS', 'METRE', 'M', 'MET', 'MÉT'].includes(code)) return 'mét';
  return MATERIAL_UNIT_OPTIONS.find((option) => option.value === code)?.shortLabel || String(unit).trim();
};
