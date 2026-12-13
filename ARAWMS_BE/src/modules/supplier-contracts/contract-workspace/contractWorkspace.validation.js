import mongoose from 'mongoose';
import { CONTRACT_STATUS } from '../../../common/constants/enums.js';
import { getBankAccountNoError, normalizeBankAccountNo } from '../../../common/utils/bankAccountValidation.js';
import { getVnPhoneError, normalizeVnPhone } from '../../../common/utils/phoneValidation.js';

const VN_PHONE_REGEX = /^(0|\+84)(3[2-9]|5[2689]|7[06-9]|8[1-9]|9[0-9])[0-9]{7}$/;
const TAX_CODE_REGEX = /^[0-9]{10}(-[0-9]{3})?$/;
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CODE_REGEX = /^[A-Z0-9_-]{2,50}$/;

const resolveObjectIdString = (val) => {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    if (val._id) return String(val._id).trim();
    if (val.id) return String(val.id).trim();
  }
  return String(val).trim();
};

const isValidObjectId = (id) => {
  const cleanId = resolveObjectIdString(id);
  return cleanId ? mongoose.Types.ObjectId.isValid(cleanId) : false;
};

const isValidDate = (d) => {
  const date = new Date(d);
  return !Number.isNaN(date.getTime());
};

const toDateKey = (d) => {
  if (!d) return '';
  const str = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toISOString().slice(0, 10);
};

/**
 * Validate Tạo mới Nhà cung ứng (UC 02)
 */
export const validateCreateSupplier = (req, res, next) => {
  const {
    supplierCode,
    supplierName,
    taxCode,
    phone,
    email,
    supplyCategory,
    bankInfo,
  } = req.body || {};

  const errors = [];

  // 1. Tên nhà cung ứng
  if (!supplierName || !String(supplierName).trim()) {
    errors.push('Tên doanh nghiệp cung ứng (supplierName) là bắt buộc.');
  } else if (String(supplierName).trim().length < 3 || String(supplierName).trim().length > 200) {
    errors.push('Tên doanh nghiệp cung ứng phải từ 3 đến 200 ký tự.');
  }

  // 2. Số điện thoại liên hệ
  const phoneErr = getVnPhoneError(phone, {
    required: true,
    allowHotline: false,
    label: 'Số điện thoại liên hệ',
  });
  if (phoneErr) {
    errors.push(phoneErr);
  } else if (req.body) {
    req.body.phone = normalizeVnPhone(phone);
  }

  // 3. Mã nhà cung ứng (nếu có)
  if (supplierCode) {
    const cleanCode = String(supplierCode).trim().toUpperCase();
    if (!CODE_REGEX.test(cleanCode)) {
      errors.push('Mã nhà cung ứng chỉ được gồm chữ cái in hoa, chữ số và gạch ngang (VD: SUP-001).');
    }
  }

  // 4. Mã số thuế
  if (!taxCode || !String(taxCode).trim()) {
    errors.push('Mã số thuế doanh nghiệp (taxCode) là bắt buộc để lập hồ sơ ký hợp đồng.');
  } else {
    const cleanTax = String(taxCode).trim();
    if (!TAX_CODE_REGEX.test(cleanTax)) {
      errors.push('Mã số thuế doanh nghiệp phải gồm 10 chữ số hoặc 13 chữ số (VD: 0301234567 hoặc 0301234567-001).');
    }
  }

  // 5. Email (nếu có)
  if (email && String(email).trim()) {
    const cleanEmail = String(email).trim();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      errors.push('Địa chỉ Email nhận hợp đồng không đúng định dạng (VD: sales@supplier.vn).');
    }
  }

  // 6. Nhóm nguyên phụ liệu cung ứng
  if (supplyCategory && !['FABRIC', 'AUXILIARY', 'BOTH'].includes(supplyCategory)) {
    errors.push('Nhóm nguyên phụ liệu cung ứng phải là FABRIC (Vải), AUXILIARY (Phụ liệu) hoặc BOTH.');
  }

  // 7. Tài khoản ngân hàng (đồng bộ: nếu khai báo 1 trường thì cần đủ Tên NH, STK, Chủ TK)
  const bankName = bankInfo?.bankName ? String(bankInfo.bankName).trim() : '';
  const accNo = normalizeBankAccountNo(bankInfo?.accountNo);
  const accHolder = bankInfo?.accountHolder ? String(bankInfo.accountHolder).trim() : '';
  const hasAnyBankField = Boolean(bankName || accNo || accHolder);

  if (hasAnyBankField) {
    if (!bankName) {
      errors.push('Vui lòng nhập Tên ngân hàng thụ hưởng khi đã khai báo thông tin tài khoản.');
    } else if (bankName.length < 2 || bankName.length > 120) {
      errors.push('Tên ngân hàng thụ hưởng phải từ 2 đến 120 ký tự.');
    }
    const accNoErr = getBankAccountNoError(accNo, {
      required: true,
      label: 'Số tài khoản ngân hàng thụ hưởng',
    });
    if (accNoErr) {
      errors.push(accNoErr);
    }
    if (!accHolder) {
      errors.push('Vui lòng nhập Tên chủ tài khoản thụ hưởng.');
    } else if (accHolder.length < 2 || accHolder.length > 120) {
      errors.push('Tên chủ tài khoản thụ hưởng phải từ 2 đến 120 ký tự.');
    }
  }

  // 9. Độ dài các trường văn bản bổ sung
  if (req.body?.representativeName && String(req.body.representativeName).trim().length > 120) {
    errors.push('Tên người đại diện pháp luật không được vượt quá 120 ký tự.');
  }
  if (req.body?.address && String(req.body.address).trim().length > 300) {
    errors.push('Địa chỉ trụ sở không được vượt quá 300 ký tự.');
  }
  if (req.body?.notes && String(req.body.notes).trim().length > 1000) {
    errors.push('Ghi chú nhà cung ứng không được vượt quá 1.000 ký tự.');
  }

  if (errors.length > 0) {
    res.status(400);
    return next(new Error(errors.join(' ')));
  }

  return next();
};

/**
 * Validate Cập nhật Nhà cung ứng (UC 03)
 */
export const validateUpdateSupplier = (req, res, next) => {
  const { id } = req.params;
  if (!id || !isValidObjectId(id)) {
    res.status(400);
    return next(new Error('ID nhà cung ứng cần cập nhật không hợp lệ (Mongo ObjectId).'));
  }
  return validateCreateSupplier(req, res, next);
};

/**
 * Validate Soạn thảo / Cập nhật Khung Hợp đồng (UC 04)
 */
export const validateDraftContract = (req, res, next) => {
  const {
    contractCode,
    contractTitle,
    contractType,
    supplierId,
    signingDate,
    effectiveFrom,
    effectiveTo,
    contractedMaterials,
    commercialTerms,
    qualityStandards,
    latePenaltyPercentPerDay,
    maxPenaltyPercent,
    breachPenaltyClause,
  } = req.body || {};

  const errors = [];

  // 1. Số hợp đồng
  if (!contractCode || !String(contractCode).trim()) {
    errors.push('Số hợp đồng kinh tế (contractCode) là bắt buộc.');
  } else {
    const cleanCode = String(contractCode).trim().toUpperCase();
    if (!CODE_REGEX.test(cleanCode)) {
      errors.push('Số hợp đồng chỉ được gồm chữ cái in hoa, chữ số và gạch nối (VD: HDK-2026-001).');
    }
  }

  // 2. Tiêu đề hợp đồng
  if (!contractTitle || !String(contractTitle).trim()) {
    errors.push('Tiêu đề hợp đồng là bắt buộc.');
  } else if (String(contractTitle).trim().length < 5 || String(contractTitle).trim().length > 250) {
    errors.push('Tiêu đề hợp đồng phải từ 5 đến 250 ký tự.');
  }

  // 3. Loại hợp đồng
  if (
    contractType &&
    !['SALES_CONTRACT', 'FRAMEWORK_AGREEMENT', 'BATCH_LUMP_SUM', 'FIXED_UNIT_PRICE'].includes(contractType)
  ) {
    errors.push('Loại hình hợp đồng không hợp lệ.');
  }

  // 4. Nhà cung ứng (Bên B)
  if (!supplierId || !isValidObjectId(supplierId)) {
    errors.push('Nhà cung ứng (Bên B) là bắt buộc và phải là ObjectId hợp lệ.');
  }

  // 5. Hiệu lực hợp đồng
  if (signingDate && !isValidDate(signingDate)) {
    errors.push('Ngày ký hợp đồng không hợp lệ.');
  }
  if (effectiveFrom && !isValidDate(effectiveFrom)) {
    errors.push('Ngày bắt đầu hiệu lực hợp đồng không hợp lệ.');
  }
  if (effectiveTo && !isValidDate(effectiveTo)) {
    errors.push('Ngày hết hạn hiệu lực hợp đồng không hợp lệ.');
  }
  if (effectiveFrom && effectiveTo && isValidDate(effectiveFrom) && isValidDate(effectiveTo)) {
    if (new Date(effectiveTo).getTime() < new Date(effectiveFrom).getTime()) {
      errors.push('Ngày hết hạn hiệu lực hợp đồng (effectiveTo) không được trước ngày bắt đầu (effectiveFrom).');
    }
  }
  if (signingDate && effectiveTo && isValidDate(signingDate) && isValidDate(effectiveTo)) {
    if (new Date(signingDate).getTime() > new Date(effectiveTo).getTime()) {
      errors.push('Ngày ký hợp đồng (signingDate) không được sau ngày hết hạn hiệu lực (effectiveTo).');
    }
  }

  // 6. Danh mục nguyên phụ liệu
  if (!Array.isArray(contractedMaterials) || contractedMaterials.length === 0) {
    errors.push('Hợp đồng phải có ít nhất 1 dòng nguyên phụ liệu cam kết cung ứng.');
  } else {
    const seenSpecKeys = new Map();

    contractedMaterials.forEach((item, index) => {
      const lineNo = index + 1;
      if (!item.rawMaterialId || !isValidObjectId(item.rawMaterialId)) {
        errors.push(`Dòng ${lineNo}: Chưa chọn mã nguyên vật liệu hợp lệ từ danh mục.`);
      }

      // Kiểm tra trùng lặp dòng nguyên phụ liệu cùng quy cách trong cùng 1 hợp đồng
      const matIdentity = `ID:${resolveObjectIdString(item.rawMaterialId)}`;
      const specSignature = [
        matIdentity,
        String(item.unitSnapshot || '').trim().toUpperCase(),
        String(item.colorSpec || '').trim().toLowerCase(),
        String(item.widthCm ?? ''),
        String(item.gsm ?? ''),
      ].join('|');
      if (matIdentity !== 'ID:') {
        if (seenSpecKeys.has(specSignature)) {
          errors.push(
            `Dòng ${lineNo}: Trùng nguyên phụ liệu và quy cách với Dòng ${seenSpecKeys.get(specSignature)}. Vui lòng gộp số lượng hoặc thay đổi quy cách khác biệt.`
          );
        } else {
          seenSpecKeys.set(specSignature, lineNo);
        }
      }

      if (!item.unitSnapshot || (typeof item.unitSnapshot === 'string' && !item.unitSnapshot.trim())) {
        errors.push(`Dòng ${lineNo}: Đơn vị tính của nguyên phụ liệu không được để trống.`);
      }

      const qty = Number(item.contractedQty);
      if (!Number.isFinite(qty) || qty <= 0) {
        errors.push(`Dòng ${lineNo}: Số lượng ký hợp đồng phải là số lớn hơn 0.`);
      }

      const hasRolls = Array.isArray(item.rollDetails) && item.rollDetails.length > 0;
      if (hasRolls) {
        const seenRollCodes = new Set();
        item.rollDetails.forEach((r, rIdx) => {
          const rNo = rIdx + 1;
          const rMeters = Number(r.lengthMeters);
          if (!Number.isFinite(rMeters) || rMeters <= 0) {
            errors.push(`Dòng ${lineNo} - Cuộn #${rNo}: Chiều dài mét vải phải là số lớn hơn 0.`);
          }
          const rQty = Number(r.rollQty ?? 1);
          if (!Number.isInteger(rQty) || rQty < 1) {
            errors.push(`Dòng ${lineNo} - Cuộn #${rNo}: Số lượng cây/cuộn phải là số nguyên từ 1 trở lên.`);
          }
          const rPrice = Number(r.rollPrice);
          if (!Number.isFinite(rPrice) || rPrice <= 0) {
            errors.push(`Dòng ${lineNo} - Cuộn #${rNo}: Giá nhập mỗi cuộn vải phải lớn hơn 0 VND.`);
          }
          const rCode = String(r.rollCode || '').trim().toUpperCase();
          if (rCode) {
            if (seenRollCodes.has(rCode)) {
              errors.push(`Dòng ${lineNo} - Cuộn #${rNo}: Mã cuộn "${rCode}" bị trùng lặp trong cùng dòng vải.`);
            } else {
              seenRollCodes.add(rCode);
            }
          }
        });
      } else {
        const price = Number(item.unitPrice);
        if (!Number.isFinite(price) || price <= 0) {
          errors.push(`Dòng ${lineNo}: Đơn giá nguyên phụ liệu phải lớn hơn 0 VND.`);
        }
      }

      if (item.vatRatePct !== undefined && item.vatRatePct !== null) {
        const vat = Number(item.vatRatePct);
        if (![0, 5, 8, 10].includes(vat)) {
          errors.push(`Dòng ${lineNo}: Thuế suất VAT chỉ chấp nhận 0%, 5%, 8% hoặc 10%.`);
        }
      }

      if (item.widthCm !== undefined && item.widthCm !== null && item.widthCm !== '') {
        const w = Number(item.widthCm);
        if (!Number.isFinite(w) || (w !== 0 && (w < 10 || w > 400))) {
          errors.push(`Dòng ${lineNo}: Khổ vải hữu dụng phải từ 10 đến 400 cm (hoặc 0 nếu là phụ liệu).`);
        }
      }

      if (item.gsm !== undefined && item.gsm !== null && item.gsm !== '') {
        const g = Number(item.gsm);
        if (!Number.isFinite(g) || (g !== 0 && (g < 10 || g > 1200))) {
          errors.push(`Dòng ${lineNo}: Định lượng vải (GSM) phải từ 10 đến 1200 g/m² (hoặc 0 nếu là phụ liệu).`);
        }
      }
    });
  }

  // 7. Điều khoản thương mại
  const defaultVatRate = Number(commercialTerms?.vatRatePct ?? 8);
  let estimatedTotalContractAmount = 0;
  if (Array.isArray(contractedMaterials)) {
    contractedMaterials.forEach((item) => {
      const rolls = Array.isArray(item.rollDetails) ? item.rollDetails : [];
      const hasRollPricing = rolls.length > 0 && rolls.some((r) => Number(r.rollPrice) > 0);
      const lineSub = hasRollPricing
        ? Math.round(
            rolls.reduce(
              (sum, r) =>
                sum +
                Math.max(1, Math.floor(Number(r.rollQty ?? 1) || 1)) *
                  Math.max(0, Number(r.rollPrice || 0)),
              0
            )
          )
        : Math.round((Number(item.contractedQty) || 0) * (Number(item.unitPrice) || 0));
      const itemVatPct = Number(item.vatRatePct ?? defaultVatRate);
      const lineVat = Math.round((lineSub * itemVatPct) / 100);
      estimatedTotalContractAmount += lineSub + lineVat;
    });
  }

  if (commercialTerms?.depositAmount !== undefined && commercialTerms?.depositAmount !== null && commercialTerms?.depositAmount !== '') {
    const depAmt = Number(commercialTerms.depositAmount);
    if (!Number.isFinite(depAmt) || depAmt < 0) {
      errors.push('Số tiền đặt cọc tạm ứng không được âm.');
    } else if (depAmt > 0 && estimatedTotalContractAmount <= 0) {
      errors.push('Tổng giá trị hợp đồng phải lớn hơn 0 đ mới có thể đặt cọc tạm ứng.');
    } else if (estimatedTotalContractAmount > 0 && depAmt > estimatedTotalContractAmount) {
      errors.push(
        `Số tiền đặt cọc tạm ứng (${Math.round(depAmt).toLocaleString('vi-VN')} đ) không được vượt quá tổng giá trị hợp đồng (${estimatedTotalContractAmount.toLocaleString('vi-VN')} đ).`
      );
    }
  }
  if (commercialTerms?.depositPercent !== undefined && commercialTerms?.depositPercent !== null) {
    const dep = Number(commercialTerms.depositPercent);
    if (!Number.isFinite(dep) || dep < 0 || dep > 100) {
      errors.push('Tỷ lệ tạm ứng đặt cọc phải từ 0% đến 100%.');
    }
  }

  if (
    commercialTerms?.paymentMethod &&
    !['BANK_TRANSFER', 'CASH', 'LETTER_OF_CREDIT'].includes(commercialTerms.paymentMethod)
  ) {
    errors.push('Phương thức thanh toán phải là BANK_TRANSFER, CASH hoặc LETTER_OF_CREDIT.');
  }

  if (
    commercialTerms?.deliveryTerm &&
    !['GIAO_TAI_KHO_BEN_A', 'GIAO_TAI_XUONG_MAY', 'NHAN_TAI_KHO_NCC'].includes(commercialTerms.deliveryTerm)
  ) {
    errors.push('Điều kiện giao hàng không hợp lệ (GIAO_TAI_KHO_BEN_A, GIAO_TAI_XUONG_MAY, NHAN_TAI_KHO_NCC).');
  }

  // 7b. Lộ trình các lần thanh toán (Payment Schedule)
  const depPct = Number(commercialTerms?.depositPercent ?? 30);
  const effFromKey = toDateKey(effectiveFrom || signingDate);
  const effToKey = toDateKey(effectiveTo);

  if (Array.isArray(commercialTerms?.paymentSchedule) && commercialTerms.paymentSchedule.length > 0) {
    const schedule = commercialTerms.paymentSchedule;
    if (schedule.length > 12) {
      errors.push('Số lần thanh toán không được vượt quá 12 lần.');
    }

    let sumInstallmentPct = 0;
    let prevDueKey = '';

    schedule.forEach((inst, idx) => {
      const stepNo = idx + 1;
      let pct = Number(inst.paymentPercent);
      const amt = Number(inst.paymentAmount);
      if ((!Number.isFinite(pct) || pct <= 0) && Number.isFinite(amt) && amt > 0) {
        pct = 1;
      }
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        errors.push(`Lần thanh toán ${stepNo}: Số tiền hoặc tỷ lệ phần trăm thanh toán phải lớn hơn 0 và không vượt quá 100% hợp đồng.`);
      } else {
        sumInstallmentPct += Number(inst.paymentPercent || pct);
      }

      if (!inst.dueDate || !isValidDate(inst.dueDate)) {
        errors.push(`Lần thanh toán ${stepNo}: Vui lòng chọn ngày thanh toán hợp lệ.`);
      } else {
        const dueKey = toDateKey(inst.dueDate);
        if (effFromKey && dueKey < effFromKey) {
          errors.push(
            `Lần thanh toán ${stepNo}: Ngày thanh toán (${dueKey}) không được trước ngày bắt đầu hiệu lực hợp đồng (${effFromKey}).`
          );
        }
        if (effToKey && dueKey > effToKey) {
          errors.push(
            `Lần thanh toán ${stepNo}: Ngày thanh toán (${dueKey}) không được sau khi hợp đồng hết hạn (${effToKey}).`
          );
        }
        if (prevDueKey && dueKey < prevDueKey) {
          errors.push(
            `Lần thanh toán ${stepNo}: Ngày thanh toán (${dueKey}) không được trước ngày của Lần ${stepNo - 1} (${prevDueKey}).`
          );
        }
        prevDueKey = dueKey;
      }
    });

    const totalPct = Number((depPct + sumInstallmentPct).toFixed(2));
    if (Math.abs(totalPct - 100) > 0.05) {
      errors.push(
        `Tổng các lần thanh toán (${Number(sumInstallmentPct.toFixed(2))}%) và tiền đặt cọc (${depPct}%) phải bằng đúng 100% tổng giá trị tiền hàng (Hiện tại: ${totalPct}%).`
      );
    }
  } else if (Number.isFinite(depPct) && depPct < 100 && commercialTerms?.paymentInstallmentsCount !== undefined) {
    errors.push('Vui lòng thiết lập đầy đủ các lần thanh toán cho phần giá trị tiền hàng còn lại.');
  }

  // 7c. Kế hoạch Lịch trình Tiếp nhận Nguyên vật liệu (Inbound Delivery Schedule)
  const rawBatchesToValidate = Array.isArray(req.body.inboundBatches)
    ? req.body.inboundBatches
    : (Array.isArray(req.body.inboundPlan?.batches) ? req.body.inboundPlan.batches : null);

  const isLockedBatchCheck = (b) => Boolean(
    b && (b.isLocked || ['VERIFIED_MATCHED', 'RECEIVED'].includes(b.status) || b.deliveryComplianceStatus === 'MATCHED')
  );
  const getBatchTotalPlannedQty = (b) =>
    (Array.isArray(b?.expectedItems) ? b.expectedItems : []).reduce(
      (sum, it) => sum + (Number(it?.plannedQty) || 0),
      0
    );

  // Kiểm tra số lượng âm trên toàn bộ mảng gửi lên, sau đó bỏ qua các đợt giao 0 số lượng (chưa khóa)
  if (rawBatchesToValidate && rawBatchesToValidate.length > 0) {
    rawBatchesToValidate.forEach((b, bIdx) => {
      const bNo = b.batchNumber || bIdx + 1;
      (Array.isArray(b?.expectedItems) ? b.expectedItems : []).forEach((it, itIdx) => {
        const q = Number(it?.plannedQty);
        if (!Number.isFinite(q) || q < 0) {
          errors.push(`Đợt ${bNo} - Dòng ${itIdx + 1}: Số lượng giao dự kiến không được âm.`);
        }
      });
    });
  }

  const batchesToValidate = rawBatchesToValidate
    ? rawBatchesToValidate.filter((b) => isLockedBatchCheck(b) || getBatchTotalPlannedQty(b) > 0)
    : null;

  if (rawBatchesToValidate && rawBatchesToValidate.length > 0 && batchesToValidate.length === 0) {
    errors.push('Phải có ít nhất 1 đợt giao hàng có số lượng nguyên phụ liệu lớn hơn 0.');
  }

  if (batchesToValidate && batchesToValidate.length > 0) {
    if (batchesToValidate.length > 12) {
      errors.push('Số đợt tiếp nhận nguyên liệu không được vượt quá 12 đợt.');
    }

    const todayKey = new Date().toLocaleDateString('en-CA');
    let prevDeliveryKey = '';

    batchesToValidate.forEach((b, bIdx) => {
      const bNo = bIdx + 1;
      if (!b.scheduledDeliveryDate || !isValidDate(b.scheduledDeliveryDate)) {
        errors.push(`Đợt ${bNo}: Vui lòng chọn ngày giao hàng dự kiến hợp lệ.`);
      } else {
        const dKey = toDateKey(b.scheduledDeliveryDate);
        const isLockedBatch = isLockedBatchCheck(b);
        if (!isLockedBatch && dKey < todayKey) {
          errors.push(
            `Đợt ${bNo}: Ngày giao hàng dự kiến (${dKey}) không được là ngày trong quá khứ.`
          );
        }
        if (effFromKey && dKey < effFromKey) {
          errors.push(
            `Đợt ${bNo}: Ngày giao hàng (${dKey}) không được trước ngày bắt đầu hiệu lực hợp đồng (${effFromKey}).`
          );
        }
        if (effToKey && dKey > effToKey) {
          errors.push(
            `Đợt ${bNo}: Ngày giao hàng (${dKey}) không được sau ngày hết hạn hợp đồng (${effToKey}).`
          );
        }
        if (prevDeliveryKey && dKey < prevDeliveryKey) {
          errors.push(
            `Đợt ${bNo}: Ngày giao hàng (${dKey}) không được trước ngày giao của Đợt ${bNo - 1} (${prevDeliveryKey}).`
          );
        }
        prevDeliveryKey = dKey;
      }
    });

    // Đối soát tổng số lượng từng dòng nguyên phụ liệu qua các đợt phải khớp với contractedQty
    // Lưu ý: Trong một hợp đồng có thể có nhiều dòng nguyên phụ liệu cùng rawMaterialId (khác quy cách/đơn giá/số lượng).
    // Phải đối soát độc lập theo từng dòng (dựa trên itemIndex hoặc vị trí dòng trong mảng contractedMaterials).
    if (Array.isArray(contractedMaterials)) {
      contractedMaterials.forEach((cm, cIdx) => {
        const cmRawId = resolveObjectIdString(cm.rawMaterialId);
        const expectedTotal = Number(cm.contractedQty || 0);

        let scheduledTotal = 0;
        batchesToValidate.forEach((b) => {
          if (!Array.isArray(b.expectedItems)) return;

          let matchedItem = null;
          // 1. Khớp theo itemIndex nếu có
          matchedItem = b.expectedItems.find(
            (it) => it.itemIndex !== undefined && it.itemIndex !== null && Number(it.itemIndex) === cIdx
          );

          // 2. Khớp theo vị trí cIdx nếu trong expectedItems có phần tử ở vị trí này
          if (!matchedItem && b.expectedItems[cIdx]) {
            const itRawId = resolveObjectIdString(b.expectedItems[cIdx].rawMaterialId);
            if (!itRawId || !cmRawId || itRawId === cmRawId) {
              matchedItem = b.expectedItems[cIdx];
            }
          }

          // 3. Fallback tìm theo rawMaterialId nếu trong hợp đồng chỉ có duy nhất 1 dòng có rawId đó
          if (!matchedItem && cmRawId) {
            const sameRawInContract = contractedMaterials.filter(
              (m) => resolveObjectIdString(m.rawMaterialId) === cmRawId
            );
            if (sameRawInContract.length === 1) {
              matchedItem = b.expectedItems.find(
                (it) => resolveObjectIdString(it.rawMaterialId) === cmRawId
              );
            }
          }

          if (matchedItem) {
            scheduledTotal += Number(matchedItem.plannedQty || 0);
          }
        });

        if (Math.abs(expectedTotal - scheduledTotal) > 0.001) {
          const matLabel = cm.materialNameSnapshot || `dòng ${cIdx + 1}`;
          errors.push(
            `Mặt hàng "${matLabel}" (Dòng #${cIdx + 1}): Tổng số lượng phân bổ qua các đợt (${scheduledTotal}) chưa khớp với số lượng cam kết trên hợp đồng (${expectedTotal}).`
          );
        }
      });
    }
  }

  // 8. Chế tài phạt vi phạm
  if (latePenaltyPercentPerDay !== undefined && latePenaltyPercentPerDay !== null) {
    const pen = Number(latePenaltyPercentPerDay);
    if (!Number.isFinite(pen) || pen < 0 || pen > 5) {
      errors.push('Mức phạt chậm giao hàng mỗi ngày phải từ 0% đến 5%/ngày.');
    }
  }

  if (maxPenaltyPercent !== undefined && maxPenaltyPercent !== null) {
    const maxPen = Number(maxPenaltyPercent);
    if (!Number.isFinite(maxPen) || maxPen < 0 || maxPen > 50) {
      errors.push('Trần mức phạt tối đa phải từ 0% đến 50% giá trị hợp đồng.');
    } else if (
      latePenaltyPercentPerDay !== undefined &&
      latePenaltyPercentPerDay !== null &&
      Number.isFinite(Number(latePenaltyPercentPerDay)) &&
      maxPen < Number(latePenaltyPercentPerDay)
    ) {
      errors.push('Trần mức phạt tối đa không được nhỏ hơn mức phạt chậm giao hàng mỗi ngày.');
    }
  }

  if (!breachPenaltyClause || !String(breachPenaltyClause).trim()) {
    errors.push('Điều khoản phạt vi phạm tiến độ và chất lượng nguyên phụ liệu là bắt buộc.');
  }

  if (req.body?.isNewVersion || req.body?.createVersion) {
    const reason = String(req.body?.amendmentReason || '').trim();
    if (!reason || reason.length < 5) {
      errors.push('Lý do điều chỉnh / nội dung phụ lục phiên bản mới là bắt buộc (tối thiểu 5 ký tự).');
    }
  }

  if (errors.length > 0) {
    res.status(400);
    return next(new Error(errors.join(' ')));
  }

  return next();
};

/**
 * Validate Params :id của Hợp đồng
 */
export const validateContractIdParam = (req, res, next) => {
  const { id } = req.params;
  if (!id || !isValidObjectId(id)) {
    res.status(400);
    return next(new Error('ID hợp đồng không hợp lệ (Mongo ObjectId).'));
  }
  return next();
};

/**
 * Validate Cập nhật trạng thái Hợp đồng
 */
export const validateContractStatusUpdate = (req, res, next) => {
  const { status } = req.body || {};
  if (!status || !CONTRACT_STATUS.includes(status)) {
    res.status(400);
    return next(new Error(`Trạng thái hợp đồng không hợp lệ. Phải thuộc: ${CONTRACT_STATUS.join(', ')}`));
  }
  return next();
};

/**
 * Validate Chấm dứt Hợp đồng Mua sắm (Accountant Contract Termination)
 */
export const validateTerminateContract = (req, res, next) => {
  const { terminationReason } = req.body || {};
  if (!terminationReason || !String(terminationReason).trim()) {
    res.status(400);
    return next(new Error('Vui lòng nhập lý do/ghi chú chấm dứt hợp đồng.'));
  }
  if (String(terminationReason).trim().length < 5) {
    res.status(400);
    return next(new Error('Lý do chấm dứt hợp đồng phải có độ dài tối thiểu 5 ký tự.'));
  }
  return next();
};

export default {
  validateCreateSupplier,
  validateUpdateSupplier,
  validateDraftContract,
  validateContractIdParam,
  validateContractStatusUpdate,
  validateTerminateContract,
};
