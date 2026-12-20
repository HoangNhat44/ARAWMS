/*
 * File: remnantRecovery.validation.js
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06
 * Description: Validation helpers for Garment Outbound Requests and Cutting Remnant Recovery.
 */

/**
 * UC-047 - Kiểm tra dữ liệu tạo yêu cầu xuất NPL: bắt buộc có mục đích và ít nhất một dòng;
 * mỗi dòng có nguyên phụ liệu và (danh sách cây vải được chọn, mỗi cây kèm số lượng xuất dự kiến > 0; hoặc số lượng > 0).
 */
export function validateCreateOutboundRequest(body = {}) {
  const purpose = String(body.purpose || '').trim();
  const lines = Array.isArray(body.lines) ? body.lines : [];

  if (!purpose) {
    const error = new Error('Vui lòng nhập mục đích xuất nguyên phụ liệu (VD: Cắt may đơn hàng, may mẫu...)');
    error.status = 400;
    error.code = 'INVALID_PURPOSE';
    throw error;
  }

  if (lines.length === 0) {
    const error = new Error('Danh sách nguyên phụ liệu cần xuất không được để trống.');
    error.status = 400;
    error.code = 'EMPTY_LINES';
    throw error;
  }

  // UC-047 - Kiểm tra từng dòng: vải gửi danh sách cây vải kèm số lượng xuất dự kiến của từng cây
  // (rolls: [{ rollId, expectedQuantity }]), phụ liệu gửi số lượng > 0.
  // Việc bắt buộc chọn cây với vải và so dự kiến với chiều dài cây được kiểm tra ở service.
  const validatedLines = lines.map((line, idx) => {
    const rawMaterialId = String(line.rawMaterialId || '').trim();
    const rawRolls = Array.isArray(line.rolls) ? line.rolls : [];
    const rolls = rawRolls.map((r) => ({
      rollId: String(r?.rollId || '').trim(),
      expectedQuantity: Number(r?.expectedQuantity),
    }));
    const rollIds = [...new Set(rolls.map((r) => r.rollId).filter(Boolean))];
    const quantity = rolls.length > 0 ? 0 : Number(line.quantity);

    if (!rawMaterialId) {
      const error = new Error(`Dòng ${idx + 1}: Vui lòng chọn nguyên phụ liệu.`);
      error.status = 400;
      error.code = 'INVALID_MATERIAL';
      throw error;
    }

    if (rollIds.length !== rolls.length) {
      const error = new Error(`Dòng ${idx + 1}: Danh sách cây vải bị trùng hoặc không hợp lệ.`);
      error.status = 400;
      error.code = 'INVALID_ROLLS';
      throw error;
    }

    if (rolls.length === 0 && (Number.isNaN(quantity) || quantity <= 0)) {
      const error = new Error(`Dòng ${idx + 1}: Vui lòng chọn cây vải hoặc nhập số lượng yêu cầu xuất lớn hơn 0.`);
      error.status = 400;
      error.code = 'INVALID_QUANTITY';
      throw error;
    }

    // Vải: mỗi cây đã chọn phải có số lượng xuất dự kiến > 0
    if (rolls.some((r) => !Number.isFinite(r.expectedQuantity) || r.expectedQuantity <= 0)) {
      const error = new Error(`Dòng ${idx + 1}: Vui lòng nhập số lượng xuất dự kiến lớn hơn 0 cho từng cây vải đã chọn.`);
      error.status = 400;
      error.code = 'INVALID_EXPECTED_QUANTITY';
      throw error;
    }

    return {
      rawMaterialId,
      quantity,
      rolls,
      note: String(line.note || '').trim(),
    };
  });

  return {
    purpose,
    department: String(body.department || 'XƯỞNG MAY').trim(),
    lines: validatedLines,
  };
}

export function validateRecordCutting(body = {}) {
  const outboundTicketId = String(body.outboundTicketId || '').trim();
  const rollId = String(body.rollId || '').trim();
  const consumedCuttingLengthMeters = Number(body.consumedCuttingLengthMeters);
  const measuredRemnantLengthMeters = Number(body.measuredRemnantLengthMeters);
  const measuredRemnantWeightKg = body.measuredRemnantWeightKg != null ? Number(body.measuredRemnantWeightKg) : undefined;

  if (!outboundTicketId) {
    const error = new Error('Thiếu ID phiếu xuất nguyên liệu gốc.');
    error.status = 400;
    error.code = 'MISSING_TICKET_ID';
    throw error;
  }

  if (!rollId) {
    const error = new Error('Thiếu ID cuộn vải được chỉ định để cắt.');
    error.status = 400;
    error.code = 'MISSING_ROLL_ID';
    throw error;
  }

  if (Number.isNaN(consumedCuttingLengthMeters) || consumedCuttingLengthMeters < 0) {
    const error = new Error('Chiều dài vải đã cắt may phải là số không âm.');
    error.status = 400;
    error.code = 'INVALID_CUTTING_LENGTH';
    throw error;
  }

  if (Number.isNaN(measuredRemnantLengthMeters) || measuredRemnantLengthMeters < 0) {
    const error = new Error('Chiều dài vải thừa đo được phải là số không âm.');
    error.status = 400;
    error.code = 'INVALID_REMNANT_LENGTH';
    throw error;
  }

  return {
    outboundTicketId,
    rollId,
    consumedCuttingLengthMeters,
    measuredRemnantLengthMeters,
    measuredRemnantWeightKg,
  };
}

