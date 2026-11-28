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
