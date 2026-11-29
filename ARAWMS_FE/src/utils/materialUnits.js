export const MATERIAL_UNIT_OPTIONS = [
  { value: 'METER', label: 'Mét (m)', shortLabel: 'm' },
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

export const isFractionalMaterialUnit = (unit) => ['METER', 'KG', 'YARD', 'GRAM', 'TON']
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
