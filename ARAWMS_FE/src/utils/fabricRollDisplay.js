/**
 * Trích xuất danh sách chi tiết từng cây vải (cuộn) từ một dòng nhập hoặc xuất nguyên phụ liệu.
 * Hỗ trợ đồng nhất cả dữ liệu xuất kho (sources / pickedSources / designatedSources)
 * và dữ liệu nhập kho (fabricRolls / rolls / selectedRolls / rollDetails).
 */
export function extractOutboundLineRolls(line = {}) {
  const raw =
    (Array.isArray(line.sources) && line.sources.length > 0 && line.sources) ||
    (Array.isArray(line.pickedSources) && line.pickedSources.length > 0 && line.pickedSources) ||
    (Array.isArray(line.designatedSources) && line.designatedSources.length > 0 && line.designatedSources) ||
    [];

  return raw
    .filter((s) => s && (s.kind === 'ROLL' || s.barcode || s.rollBarcode))
    .map((s, idx) => ({
      code: s.barcode || s.rollBarcode || `Cây #${idx + 1}`,
      qty: Number(s.quantity ?? s.lengthMeters ?? 0),
      expectedUsageQty: s.expectedUsageQty != null ? Number(s.expectedUsageQty) : null,
      expectedRemnantQty: s.expectedRemnantQty != null ? Number(s.expectedRemnantQty) : null,
      locationCode: s.locationCode || '',
      kind: s.kind || 'ROLL',
    }));
}

export function extractInboundLineRolls(line = {}) {
  const raw =
    (Array.isArray(line.fabricRolls) && line.fabricRolls.length > 0 && line.fabricRolls) ||
    (Array.isArray(line.rolls) && line.rolls.length > 0 && line.rolls) ||
    (Array.isArray(line.selectedRolls) && line.selectedRolls.length > 0 && line.selectedRolls) ||
    (Array.isArray(line.rollDetails) && line.rollDetails.length > 0 && line.rollDetails) ||
    [];

  const expanded = [];
  raw.forEach((r, idx) => {
    if (!r) return;
    const count = Math.max(1, Math.floor(Number(r.rollQty || 1) || 1));
    const baseCode = r.rollBarcode || r.supplierRollCode || r.rollCode || r.barcode || `C-${String(idx + 1).padStart(2, '0')}`;
    const qty = Number(r.lengthMeters ?? r.initialLengthMeters ?? r.quantity ?? r.weightKg ?? 0);
    const locationCode = r.locationCode || r.locationId?.locationCode || '';
    if (count > 1 && !r.rollBarcode) {
      expanded.push({
        code: `${baseCode} (×${count} cây)`,
        qty,
        locationCode,
        isGrouped: true,
        rollQty: count,
      });
    } else {
      expanded.push({
        code: baseCode,
        qty,
        locationCode,
        isGrouped: false,
        rollQty: 1,
      });
    }
  });
  return expanded;
}
