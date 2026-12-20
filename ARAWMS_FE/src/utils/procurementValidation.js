/**
 * FRONTEND VALIDATION RULES FOR ACCOUNTANT PROCUREMENT WORKSPACE
 */

export const VN_PHONE_REGEX = /^0(3[2-9]|5[2689]|7[06-9]|8[1-9]|9[0-9])[0-9]{7}$/;
export const VN_HOTLINE_OR_LANDLINE_REGEX = /^(1800\d{4,6}|1900\d{4,6}|02\d{8,9})$/;
export const TAX_CODE_REGEX = /^[0-9]{10}(-[0-9]{3})?$/;
export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
export const STRICT_CODE_REGEX = /^[A-Z0-9_-]{2,50}$/;
export const CODE_REGEX = /^[A-Z0-9_\-\/]{2,50}$/;
export const BANK_ACCOUNT_NO_REGEX = /^\d{6,20}$/;

export const normalizeBankAccountNo = (raw) => String(raw ?? '').replace(/\s+/g, '');

export const validateBankAccountNo = (
  raw,
  { required = false, label = 'Số tài khoản ngân hàng' } = {}
) => {
  const clean = normalizeBankAccountNo(raw);
  if (!clean) {
    return required ? `Vui lòng nhập ${label}.` : '';
  }
  if (!/^\d+$/.test(clean)) {
    return `${label} chỉ được chứa chữ số (0-9), không chứa chữ cái hay ký tự đặc biệt.`;
  }
  if (!BANK_ACCOUNT_NO_REGEX.test(clean)) {
    return `${label} phải gồm từ 6 đến 20 chữ số (VD: 0123456789).`;
  }
  if (/^0+$/.test(clean)) {
    return `${label} không hợp lệ (không được gồm toàn chữ số 0).`;
  }
  return '';
};

export const normalizeVnPhone = (phone) => {
  const cleaned = String(phone || '').trim().replace(/[\s.-]+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+84')) return `0${cleaned.slice(3)}`;
  if (cleaned.startsWith('84') && cleaned.length === 11) return `0${cleaned.slice(2)}`;
  return cleaned;
};

export const validateVnPhone = (
  raw,
  { required = false, allowHotline = false, label = 'Số điện thoại' } = {}
) => {
  const clean = normalizeVnPhone(raw);
  if (!clean) {
    return required ? `Vui lòng nhập ${label}.` : '';
  }
  if (!/^\d+$/.test(clean)) {
    return `${label} chỉ được chứa chữ số (0-9), không chứa chữ cái hay ký tự đặc biệt.`;
  }
  if (VN_PHONE_REGEX.test(clean)) return '';
  if (allowHotline && VN_HOTLINE_OR_LANDLINE_REGEX.test(clean)) return '';
  return `${label} không đúng định dạng Việt Nam (10 chữ số di động đầu 03, 05, 07, 08, 09 — VD: 0901234567).`;
};

export const validateSupplierForm = (formData, existingSuppliers = [], editingSupplierId = null) => {
  const errors = {};
  const peers = Array.isArray(existingSuppliers)
    ? existingSuppliers.filter((s) => String(s._id || s.id || '') !== String(editingSupplierId || ''))
    : [];

  // 1. Tên nhà cung ứng + check trùng
  const cleanName = String(formData.supplierName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) {
    errors.supplierName = 'Vui lòng nhập Tên pháp nhân doanh nghiệp cung ứng.';
  } else if (cleanName.length < 3) {
    errors.supplierName = 'Tên doanh nghiệp phải có ít nhất 3 ký tự.';
  } else if (cleanName.length > 200) {
    errors.supplierName = 'Tên doanh nghiệp không được vượt quá 200 ký tự.';
  } else {
    const dupName = peers.find(
      (s) => String(s.supplierName || '').trim().replace(/\s+/g, ' ').toLowerCase() === cleanName.toLowerCase()
    );
    if (dupName) {
      errors.supplierName = `Tên doanh nghiệp đã tồn tại ở NCC ${dupName.supplierCode}.`;
    }
  }

  // 2. Mã số thuế + check trùng
  const cleanTax = String(formData.taxCode || '').trim();
  if (!cleanTax) {
    errors.taxCode = 'Vui lòng nhập Mã số thuế doanh nghiệp (10 hoặc 13 số).';
  } else if (!TAX_CODE_REGEX.test(cleanTax)) {
    errors.taxCode = 'MST không hợp lệ. Phải gồm 10 chữ số hoặc 13 số (VD: 0301234567 hoặc 0301234567-001).';
  } else {
    const dupTax = peers.find((s) => String(s.taxCode || '').trim().toLowerCase() === cleanTax.toLowerCase());
    if (dupTax) {
      errors.taxCode = `Mã số thuế "${cleanTax}" đã thuộc về NCC ${dupTax.supplierCode} (${dupTax.supplierName}).`;
    }
  }

  // 3. Số điện thoại liên hệ + check trùng (chuẩn hóa 0 <-> +84)
  const cleanPhone = String(formData.phone || '').replace(/\s+/g, '');
  if (!cleanPhone) {
    errors.phone = 'Vui lòng nhập Số điện thoại liên hệ.';
  } else if (!VN_PHONE_REGEX.test(cleanPhone)) {
    errors.phone = 'SĐT không đúng định dạng di động Việt Nam (10 số, VD: 0901234567).';
  } else {
    const normPhone = normalizeVnPhone(cleanPhone);
    const dupPhone = peers.find((s) => normalizeVnPhone(s.phone) === normPhone);
    if (dupPhone) {
      errors.phone = `Số điện thoại "${normPhone}" đã thuộc về NCC ${dupPhone.supplierCode} (${dupPhone.supplierName}).`;
    }
  }

  // 4. Mã nhà cung ứng + check trùng
  const cleanCode = String(formData.supplierCode || '').trim().toUpperCase();
  if (!cleanCode) {
    errors.supplierCode = 'Vui lòng nhập Mã nhà cung ứng.';
  } else if (!STRICT_CODE_REGEX.test(cleanCode)) {
    errors.supplierCode = 'Mã NCC chỉ gồm chữ cái in hoa, chữ số, gạch dưới hoặc gạch nối (VD: SUP-001).';
  } else {
    const dupCode = peers.find((s) => String(s.supplierCode || '').trim().toUpperCase() === cleanCode);
    if (dupCode) {
      errors.supplierCode = `Mã NCC "${cleanCode}" đã tồn tại (${dupCode.supplierName}).`;
    }
  }

  // 5. Email + check trùng
  const cleanEmail = String(formData.email || '').trim().toLowerCase();
  if (cleanEmail) {
    if (!EMAIL_REGEX.test(cleanEmail)) {
      errors.email = 'Email không đúng định dạng (VD: sales@supplier.vn).';
    } else {
      const dupEmail = peers.find((s) => String(s.email || '').trim().toLowerCase() === cleanEmail);
      if (dupEmail) {
        errors.email = `Email "${cleanEmail}" đã thuộc về NCC ${dupEmail.supplierCode} (${dupEmail.supplierName}).`;
      }
    }
  }

  // 6. Tài khoản ngân hàng (đồng bộ đủ 3 trường & check trùng STK)
  const bankName = String(formData.bankName || '').trim();
  const accNo = normalizeBankAccountNo(formData.accountNo);
  const accHolder = String(formData.accountHolder || '').trim();
  const hasAnyBankField = Boolean(bankName || accNo || accHolder);

  if (hasAnyBankField) {
    if (!bankName) {
      errors.bankName = 'Vui lòng nhập Tên ngân hàng thụ hưởng.';
    } else if (bankName.length < 2 || bankName.length > 120) {
      errors.bankName = 'Tên ngân hàng thụ hưởng phải từ 2 đến 120 ký tự.';
    }
    const accErr = validateBankAccountNo(accNo, {
      required: true,
      label: 'Số tài khoản ngân hàng thụ hưởng',
    });
    if (accErr) {
      errors.accountNo = accErr;
    } else {
      const dupAcc = peers.find(
        (s) => normalizeBankAccountNo(s.bankInfo?.accountNo) === accNo
      );
      if (dupAcc) {
        errors.accountNo = `Số tài khoản "${accNo}" đã được đăng ký cho NCC ${dupAcc.supplierCode} (${dupAcc.supplierName}).`;
      }
    }
    if (!accHolder) {
      errors.accountHolder = 'Vui lòng nhập Tên chủ tài khoản thụ hưởng.';
    } else if (accHolder.length < 2 || accHolder.length > 120) {
      errors.accountHolder = 'Tên chủ tài khoản thụ hưởng phải từ 2 đến 120 ký tự.';
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
};

export const isRollFabricLine = (item) => {
  if (!item) return false;
  if (item.category === 'FABRIC_ROLL' || item.materialType === 'FABRIC') return true;
  if (item.rawMaterialId?.category === 'FABRIC_ROLL' || item.rawMaterialId?.materialType === 'FABRIC') return true;
  if (Array.isArray(item.rollDetails) && item.rollDetails.length > 0) return true;
  const unit = String(
    item.unitSnapshot || item.unit || item.rawMaterialId?.unit || ''
  ).toUpperCase();
  if (['METER', 'MET', 'M', 'ROLL', 'CUON', 'CAY', 'YARD', 'YD', 'CAY_VAI', 'CUON_VAI', 'KG', 'KILOGRAM'].includes(unit)) return true;
  const name = String(
    item.materialNameSnapshot || item.materialName || item.rawMaterialId?.materialName || ''
  ).toLowerCase().normalize('NFC');
  const code = String(
    item.materialCodeSnapshot || item.materialCode || item.rawMaterialId?.materialCode || ''
  ).toLowerCase();
  const fabricKeywords = ['vải', 'vai', 'thun', 'cotton', 'kaki', 'chiffon', 'silk', 'denim', 'linen', 'spandex', 'viscose', 'modal', 'poly', 'kate', 'jean', 'dệt'];
  if (fabricKeywords.some((kw) => name.includes(kw) || code.includes(kw))) return true;
  return false;
};

export const validateContractForm = (
  contractForm,
  existingContracts = [],
  editingContractId = null,
  existingMaterials = []
) => {
  const errors = {};
  const materialErrors = {};

  // 1. Số hợp đồng + check trùng
  const cleanContractCode = String(contractForm.contractCode || '').trim().toUpperCase();
  if (!cleanContractCode) {
    errors.contractCode = 'Vui lòng nhập Số hợp đồng kinh tế.';
  } else if (!STRICT_CODE_REGEX.test(cleanContractCode)) {
    errors.contractCode = 'Số hợp đồng chỉ gồm chữ cái in hoa, chữ số, gạch dưới và gạch nối (VD: HDK-2026-001).';
  } else if (Array.isArray(existingContracts) && existingContracts.length > 0) {
    const dupContract = existingContracts.find(
      (c) =>
        String(c._id || c.id || '') !== String(editingContractId || '') &&
        String(c.contractCode || '').trim().toUpperCase() === cleanContractCode
    );
    if (dupContract) {
      errors.contractCode = `Số hợp đồng "${cleanContractCode}" đã tồn tại trong hệ thống.`;
    }
  }

  // 2. Tên hợp đồng
  if (!contractForm.contractTitle || !contractForm.contractTitle.trim()) {
    errors.contractTitle = 'Vui lòng nhập Tiêu đề / Tên hợp đồng.';
  } else if (contractForm.contractTitle.trim().length < 5 || contractForm.contractTitle.trim().length > 250) {
    errors.contractTitle = 'Tiêu đề hợp đồng phải từ 5 đến 250 ký tự.';
  }

  // 3. Nhà cung ứng
  if (!contractForm.supplierId) {
    errors.supplierId = 'Vui lòng chọn Nhà cung ứng (Bên B) cho hợp đồng.';
  }

  // 4. Ngày hiệu lực
  if (!contractForm.signingDate) {
    errors.signingDate = 'Vui lòng chọn Ngày ký hợp đồng.';
  }
  if (!contractForm.effectiveFrom) {
    errors.effectiveFrom = 'Vui lòng chọn Ngày bắt đầu hiệu lực.';
  }
  if (!contractForm.effectiveTo) {
    errors.effectiveTo = 'Vui lòng chọn Ngày hết hạn hiệu lực.';
  }
  if (contractForm.effectiveFrom && contractForm.effectiveTo) {
    if (new Date(contractForm.effectiveTo).getTime() < new Date(contractForm.effectiveFrom).getTime()) {
      errors.effectiveTo = 'Ngày hết hạn hiệu lực không được xảy ra trước ngày bắt đầu.';
    }
  }
  if (contractForm.signingDate && contractForm.effectiveTo) {
    if (new Date(contractForm.signingDate).getTime() > new Date(contractForm.effectiveTo).getTime()) {
      errors.signingDate = 'Ngày ký hợp đồng không được sau ngày hết hạn hiệu lực.';
    }
  }

  // 5. Danh mục nguyên phụ liệu (kèm kiểm tra trùng dòng, trùng mã cuộn)
  if (!Array.isArray(contractForm.contractedMaterials) || contractForm.contractedMaterials.length === 0) {
    errors.contractedMaterials = 'Hợp đồng phải có ít nhất 1 dòng nguyên phụ liệu cam kết.';
  } else {
    const seenSpecKeys = new Map();

    contractForm.contractedMaterials.forEach((item, index) => {
      const lineErr = {};
      if (!item.rawMaterialId || item.rawMaterialId === '__CREATE_NEW__' || item.rawMaterialId === '__NEW__') {
        lineErr.rawMaterialId = 'Vui lòng chọn nguyên phụ liệu từ danh mục hiện có.';
      }

      const matIdentity = `ID:${String(item.rawMaterialId?._id || item.rawMaterialId || '').trim()}`;
      const specSignature = [
        matIdentity,
        String(item.unitSnapshot || '').trim().toUpperCase(),
        String(item.colorSpec || '').trim().toLowerCase(),
        String(item.widthCm ?? ''),
        String(item.gsm ?? ''),
      ].join('|');
      if (matIdentity !== 'ID:') {
        if (seenSpecKeys.has(specSignature)) {
          lineErr.rawMaterialId = `Trùng nguyên phụ liệu và quy cách với Dòng #${seenSpecKeys.get(specSignature)}. Hãy gộp số lượng hoặc chỉnh quy cách.`;
        } else {
          seenSpecKeys.set(specSignature, index + 1);
        }
      }

      if (!item.unitSnapshot || !String(item.unitSnapshot).trim()) {
        lineErr.unitSnapshot = 'Đơn vị tính không được để trống.';
      }
      const qty = Number(item.contractedQty);
      if (!Number.isFinite(qty) || qty <= 0) {
        lineErr.contractedQty = 'Số lượng ký phải > 0.';
      }
      const isFabric = isRollFabricLine(item);
      if (isFabric && Array.isArray(item.rollDetails) && item.rollDetails.length > 0) {
        const seenRollCodes = new Set();
        let hasDupRollCode = false;
        let hasInvalidRollPrice = false;
        const hasInvalidRoll = item.rollDetails.some((r) => {
          const rCode = String(r.rollCode || '').trim().toUpperCase();
          if (rCode) {
            if (seenRollCodes.has(rCode)) hasDupRollCode = true;
            else seenRollCodes.add(rCode);
          }
          if (!Number.isFinite(Number(r.rollPrice)) || Number(r.rollPrice) <= 0) {
            hasInvalidRollPrice = true;
          }
          return (
            !Number(r.lengthMeters) ||
            Number(r.lengthMeters) <= 0 ||
            !Number.isInteger(Number(r.rollQty ?? 1)) ||
            Number(r.rollQty ?? 1) < 1
          );
        });
        if (hasInvalidRoll) {
          lineErr.rollDetails = 'Số lượng cuộn phải là số nguyên ≥ 1 và chiều dài mỗi cuộn phải lớn hơn 0.';
        } else if (hasInvalidRollPrice) {
          lineErr.rollDetails = 'Vui lòng nhập giá nhập cho mỗi cuộn vải lớn hơn 0 đ.';
        } else if (hasDupRollCode) {
          lineErr.rollDetails = 'Mã cuộn vải bị trùng lặp trong cùng dòng vải.';
        }
      } else {
        const price = Number(item.unitPrice);
        if (!Number.isFinite(price) || price <= 0) {
          lineErr.unitPrice = 'Đơn giá phải lớn hơn 0 đ.';
        }
      }
      if (item.widthCm !== undefined && item.widthCm !== '') {
        const w = Number(item.widthCm);
        if (!Number.isFinite(w) || (w !== 0 && (w < 10 || w > 400))) {
          lineErr.widthCm = 'Khổ vải: 10 - 400 cm (hoặc 0 nếu là phụ liệu).';
        }
      }
      if (item.gsm !== undefined && item.gsm !== '') {
        const g = Number(item.gsm);
        if (!Number.isFinite(g) || (g !== 0 && (g < 10 || g > 1200))) {
          lineErr.gsm = 'GSM: 10 - 1200 g/m² (hoặc 0 nếu là phụ liệu).';
        }
      }

      if (Object.keys(lineErr).length > 0) {
        materialErrors[index] = lineErr;
      }
    });

    if (Object.keys(materialErrors).length > 0) {
      errors.materialLines = materialErrors;
    }
  }

  // 6. Điều khoản thương mại & Lộ trình các lần thanh toán
  const defaultVatRate = Number(contractForm.commercialTerms?.vatRatePct ?? 8);
  let estimatedGrandTotal = 0;
  if (Array.isArray(contractForm.contractedMaterials)) {
    contractForm.contractedMaterials.forEach((line) => {
      const rolls = Array.isArray(line.rollDetails) ? line.rollDetails : [];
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
        : Math.round((Number(line.contractedQty) || 0) * (Number(line.unitPrice) || 0));
      const itemVatPct = Number(line.vatRatePct ?? defaultVatRate);
      const lineVat = Math.round((lineSub * itemVatPct) / 100);
      estimatedGrandTotal += lineSub + lineVat;
    });
  }

  const rawDepAmt = contractForm.commercialTerms?.depositAmount;
  if (rawDepAmt !== undefined && rawDepAmt !== null && rawDepAmt !== '') {
    const depAmt = Number(rawDepAmt);
    if (!Number.isFinite(depAmt) || depAmt < 0) {
      errors.depositAmount = 'Số tiền đặt cọc không được âm.';
    } else if (depAmt > 0 && estimatedGrandTotal <= 0) {
      errors.depositAmount = 'Vui lòng nhập nguyên phụ liệu và giá trị hợp đồng trước khi nhập tiền đặt cọc.';
    } else if (estimatedGrandTotal > 0 && depAmt > estimatedGrandTotal) {
      errors.depositAmount = `Số tiền đặt cọc (${Math.round(depAmt).toLocaleString('vi-VN')} đ) không được vượt quá tổng giá trị hợp đồng (${estimatedGrandTotal.toLocaleString('vi-VN')} đ).`;
    }
  }
  const dep = Number(contractForm.commercialTerms?.depositPercent);
  if (!errors.depositAmount && (Number.isNaN(dep) || dep < 0 || dep > 100)) {
    errors.depositPercent = 'Tỷ lệ đặt cọc phải từ 0% đến 100%.';
  }

  const schedule = Array.isArray(contractForm.commercialTerms?.paymentSchedule)
    ? contractForm.commercialTerms.paymentSchedule
    : [];
  const installmentsCount = Number(
    contractForm.commercialTerms?.paymentInstallmentsCount ?? schedule.length
  );

  if (!Number.isNaN(dep) && dep < 100) {
    if (!Number.isInteger(installmentsCount) || installmentsCount < 1 || installmentsCount > 12) {
      errors.paymentInstallmentsCount = 'Số lần thanh toán phải từ 1 đến 12 đợt.';
    } else if (schedule.length !== installmentsCount) {
      errors.paymentSchedule = `Vui lòng thiết lập đầy đủ ${installmentsCount} lần thanh toán.`;
    } else {
      const paymentScheduleErrors = {};
      const effFromKey = String(contractForm.effectiveFrom || '').slice(0, 10);
      const effToKey = String(contractForm.effectiveTo || '').slice(0, 10);
      let sumInstallmentPct = 0;
      let prevDueKey = null;

      schedule.forEach((inst, idx) => {
        const rowErr = {};
        const stepNo = idx + 1;
        const pct = Number(inst.paymentPercent);
        const amt = Number(inst.paymentAmount);

        if ((inst.paymentAmount === '' || inst.paymentAmount === null || Number.isNaN(amt)) && (inst.paymentPercent === '' || inst.paymentPercent === null || Number.isNaN(pct))) {
          rowErr.paymentAmount = `Nhập số tiền thanh toán lần ${stepNo}.`;
        } else if (amt <= 0 && pct <= 0) {
          rowErr.paymentAmount =
            idx === schedule.length - 1
              ? 'Số tiền lần cuối phải > 0 đ (Tổng cọc & các lần trước đã chạm/vượt 100% hợp đồng).'
              : `Số tiền thanh toán lần ${stepNo} phải > 0 đ.`;
        } else if (pct > 100) {
          rowErr.paymentAmount = `Số tiền thanh toán lần ${stepNo} không được vượt quá 100% giá trị hợp đồng.`;
        } else {
          sumInstallmentPct += pct;
        }

        const dueKey = String(inst.dueDate || '').slice(0, 10);
        if (!dueKey) {
          rowErr.dueDate = `Chọn ngày thanh toán lần ${stepNo}.`;
        } else {
          if (effFromKey && dueKey < effFromKey) {
            rowErr.dueDate = `Không được trước ngày hiệu lực HĐ (${effFromKey.split('-').reverse().join('/')}).`;
          } else if (effToKey && dueKey > effToKey) {
            rowErr.dueDate = `Không được sau ngày hết hạn HĐ (${effToKey.split('-').reverse().join('/')}).`;
          } else if (prevDueKey && dueKey < prevDueKey) {
            rowErr.dueDate = `Phải sau hoặc cùng ngày với lần ${stepNo - 1} (${prevDueKey.split('-').reverse().join('/')}).`;
          }
          prevDueKey = dueKey;
        }

        if (Object.keys(rowErr).length > 0) {
          paymentScheduleErrors[idx] = rowErr;
        }
      });

      if (Object.keys(paymentScheduleErrors).length > 0) {
        errors.paymentScheduleLines = paymentScheduleErrors;
      }

      const totalAllocatedPct = Number((dep + sumInstallmentPct).toFixed(2));
      if (Math.abs(totalAllocatedPct - 100) > 0.01) {
        errors.paymentSchedule = `Tổng tiền cọc (${dep}%) và các lần thanh toán (${Number(sumInstallmentPct.toFixed(2))}%) hiện là ${totalAllocatedPct}%, bắt buộc phải bằng đúng 100% tổng giá trị hợp đồng.`;
      }
    }
  } else if (dep === 100 && schedule.length > 0) {
    errors.paymentSchedule = 'Khi đặt cọc 100%, số lần thanh toán tiếp theo phải là 0.';
  }

  // 6b. Kế hoạch Lịch trình Tiếp nhận Nguyên vật liệu (Inbound Delivery Schedule)
  if (Array.isArray(contractForm.inboundBatches) && contractForm.inboundBatches.length > 0) {
    const inboundBatchErrors = {};
    const todayKey = new Date().toLocaleDateString('en-CA');
    let prevDeliveryDate = null;
    const itemQtyByLineIdx = {};
    const itemQtySumMap = {};
    let nonEmptyBatchCount = 0;

    contractForm.inboundBatches.forEach((b, bIdx) => {
      const bErr = {};
      const batchNo = b.batchNumber || bIdx + 1;
      const isLockedBatch = Boolean(
        b.isLocked || ['VERIFIED_MATCHED', 'RECEIVED'].includes(b.status) || b.deliveryComplianceStatus === 'MATCHED'
      );

      const lineItemErrors = {};
      let batchTotalQty = 0;
      if (Array.isArray(b.expectedItems)) {
        b.expectedItems.forEach((it, itIdx) => {
          const rawId = String(it.rawMaterialId);
          const q = Number(it.plannedQty);
          if (Number.isNaN(q) || q < 0) {
            lineItemErrors[itIdx] = 'Số lượng không được âm.';
          } else {
            batchTotalQty += q;
            itemQtyByLineIdx[itIdx] = (itemQtyByLineIdx[itIdx] || 0) + q;
            itemQtySumMap[rawId] = (itemQtySumMap[rawId] || 0) + q;
          }
        });
      }

      // Đợt chưa khóa có tổng số lượng = 0 sẽ bị bỏ qua khi lưu → không bắt lỗi ngày giao
      const isEffectiveBatch = isLockedBatch || batchTotalQty > 0;
      if (isEffectiveBatch) {
        nonEmptyBatchCount += 1;
        if (!b.scheduledDeliveryDate) {
          bErr.scheduledDeliveryDate = `Vui lòng chọn Ngày giao hàng đợt ${batchNo}.`;
        } else {
          const dKey = String(b.scheduledDeliveryDate).slice(0, 10);
          const currTime = new Date(b.scheduledDeliveryDate).getTime();
          if (!isLockedBatch && dKey < todayKey) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được là ngày trong quá khứ.`;
          } else if (contractForm.effectiveFrom && currTime < new Date(contractForm.effectiveFrom).getTime()) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được trước ngày bắt đầu hợp đồng.`;
          } else if (contractForm.effectiveTo && currTime > new Date(contractForm.effectiveTo).getTime()) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được sau ngày hết hạn hợp đồng.`;
          } else if (prevDeliveryDate && currTime < prevDeliveryDate) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được trước ngày giao đợt trước.`;
          }
          prevDeliveryDate = currTime;
        }
      }

      if (Object.keys(lineItemErrors).length > 0) {
        bErr.itemErrors = lineItemErrors;
      }

      if (Object.keys(bErr).length > 0) {
        inboundBatchErrors[bIdx] = bErr;
      }
    });

    if (nonEmptyBatchCount === 0) {
      errors.inboundBatches = 'Phải có ít nhất 1 đợt giao hàng có số lượng nguyên phụ liệu lớn hơn 0.';
    }

    if (Object.keys(inboundBatchErrors).length > 0) {
      errors.inboundBatchErrors = inboundBatchErrors;
    }

    // Đối soát tổng số lượng phân bổ qua các đợt so với số lượng ký hợp đồng (theo đúng từng dòng cIdx)
    if (Array.isArray(contractForm.contractedMaterials)) {
      const allocationMismatchMessages = [];
      contractForm.contractedMaterials.forEach((cm, cIdx) => {
        const rawId = String(cm.rawMaterialId);
        const contracted = Number(cm.contractedQty || 0);
        const scheduled =
          itemQtyByLineIdx[cIdx] !== undefined
            ? itemQtyByLineIdx[cIdx]
            : itemQtySumMap[rawId] || 0;
        if (Math.abs(contracted - scheduled) > 0.001) {
          const matLabel = `${cm.materialNameSnapshot || `Mặt hàng #${cIdx + 1}`} (${cm.unitSnapshot || 'ĐVT'})`;
          allocationMismatchMessages.push(
            `"${matLabel}": đã phân bổ ${scheduled} / ${contracted} (chênh lệch ${contracted - scheduled}).`
          );
        }
      });

      if (allocationMismatchMessages.length > 0) {
        errors.inboundBatches = `Tổng số lượng các đợt giao chưa khớp 100% với số lượng cam kết: ${allocationMismatchMessages.join('; ')}`;
      }
    }
  }

  // 7. Chế tài phạt vi phạm
  const latePen = Number(contractForm.latePenaltyPercentPerDay);
  if (Number.isNaN(latePen) || latePen < 0 || latePen > 5) {
    errors.latePenaltyPercentPerDay = 'Mức phạt mỗi ngày phải từ 0% đến 5%/ngày.';
  }

  const maxPen = Number(contractForm.maxPenaltyPercent);
  if (Number.isNaN(maxPen) || maxPen < 0 || maxPen > 50) {
    errors.maxPenaltyPercent = 'Trần phạt tối đa phải từ 0% đến 50%.';
  } else if (!Number.isNaN(latePen) && maxPen < latePen) {
    errors.maxPenaltyPercent = 'Trần phạt tối đa không được nhỏ hơn mức phạt mỗi ngày.';
  }

  if (!contractForm.breachPenaltyClause || !contractForm.breachPenaltyClause.trim()) {
    errors.breachPenaltyClause = 'Vui lòng nhập Điều khoản phạt vi phạm tiến độ và chất lượng.';
  }

  // 8. Lý do điều chỉnh phiên bản mới
  if (contractForm.isNewVersion) {
    const reason = String(contractForm.amendmentReason || '').trim();
    if (!reason || reason.length < 5) {
      errors.amendmentReason = 'Vui lòng nhập Lý do điều chỉnh / Nội dung phụ lục phiên bản mới (tối thiểu 5 ký tự).';
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
};

export const validateInboundPlanForm = (planForm) => {
  const errors = {};
  const itemErrors = {};

  // 1. Mã kế hoạch
  if (!planForm.planCode || !planForm.planCode.trim()) {
    errors.planCode = 'Vui lòng nhập Mã kế hoạch tiếp nhận.';
  } else if (!CODE_REGEX.test(planForm.planCode.trim().toUpperCase())) {
    errors.planCode = 'Mã kế hoạch chỉ gồm chữ cái, chữ số, gạch nối và gạch chéo (VD: KH-NHAP-001 hoặc KH-NHAP-001/D1).';
  }

  // 2. Hợp đồng
  if (!planForm.contractId) {
    errors.contractId = 'Vui lòng chọn Hợp đồng nguyên phụ liệu đang có hiệu lực.';
  }

  // 2.1 Lý do điều chỉnh (khi tạo phiên bản mới / amend)
  if (planForm.isNewVersion) {
    if (!planForm.amendmentReason || !planForm.amendmentReason.trim()) {
      errors.amendmentReason = 'Vui lòng nhập Lý do điều chỉnh kế hoạch tiếp nhận / Nội dung cập nhật.';
    } else if (planForm.amendmentReason.trim().length < 5) {
      errors.amendmentReason = 'Lý do điều chỉnh kế hoạch phải có ít nhất 5 ký tự.';
    }
  }

  // 3. Nếu là chia nhiều đợt nhập (batches mode) — bỏ qua các đợt có tổng số lượng = 0 khi lưu
  if (Array.isArray(planForm.batches) && planForm.batches.length > 0) {
    const batchErrors = {};
    const todayKey = new Date().toLocaleDateString('en-CA');
    let prevDeliveryDate = null;
    let nonEmptyBatchCount = 0;

    planForm.batches.forEach((b, bIdx) => {
      const bErr = {};
      const batchNo = b.batchNumber || bIdx + 1;
      const isLockedBatch = Boolean(
        b.isLocked || ['VERIFIED_MATCHED', 'RECEIVED'].includes(b.status) || b.deliveryComplianceStatus === 'MATCHED'
      );

      let batchTotalQty = 0;
      if (!Array.isArray(b.expectedItems) || b.expectedItems.length === 0) {
        bErr.expectedItems = `Đợt ${batchNo} phải có ít nhất 1 mặt hàng.`;
      } else {
        const bItemErrors = {};
        const isMultiBatch = planForm.batches.length > 1;

        b.expectedItems.forEach((item, itemIdx) => {
          const q = Number(item.plannedQty);
          if (!Number.isFinite(q) || q < 0 || (!isMultiBatch && q <= 0)) {
            bItemErrors[itemIdx] = isMultiBatch
              ? 'Số lượng đợt này không được nhỏ hơn 0.'
              : 'Số lượng đợt này phải > 0.';
          } else {
            batchTotalQty += q;
          }
        });

        if (Object.keys(bItemErrors).length > 0) {
          bErr.itemErrors = bItemErrors;
        }
      }

      const isEffectiveBatch = isLockedBatch || batchTotalQty > 0;
      if (isEffectiveBatch) {
        nonEmptyBatchCount += 1;
        if (!b.scheduledDeliveryDate) {
          bErr.scheduledDeliveryDate = `Vui lòng chọn Ngày giao hàng đợt ${batchNo}.`;
        } else {
          const dKey = String(b.scheduledDeliveryDate).slice(0, 10);
          const currTime = new Date(b.scheduledDeliveryDate).getTime();
          if (!isLockedBatch && dKey < todayKey) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được là ngày trong quá khứ.`;
          } else if (prevDeliveryDate && currTime < prevDeliveryDate) {
            bErr.scheduledDeliveryDate = `Ngày giao đợt ${batchNo} không được trước đợt trước.`;
          }
          prevDeliveryDate = currTime;
        }
      }

      if (Object.keys(bErr).length > 0) {
        batchErrors[bIdx] = bErr;
      }
    });

    if (nonEmptyBatchCount === 0) {
      errors.expectedItems = 'Kế hoạch phải có ít nhất 1 đợt giao hàng có tổng số lượng lớn hơn 0.';
    }

    if (Object.keys(batchErrors).length > 0) {
      errors.batchErrors = batchErrors;
    }
  } else {
    // 4. Nếu là 1 đợt đơn lẻ
    if (!planForm.scheduledDeliveryDate) {
      errors.scheduledDeliveryDate = 'Vui lòng chọn Ngày giao hàng dự kiến về kho.';
    }

    if (!Array.isArray(planForm.expectedItems) || planForm.expectedItems.length === 0) {
      errors.expectedItems = 'Kế hoạch phải có ít nhất 1 mặt hàng nguyên phụ liệu.';
    } else {
      planForm.expectedItems.forEach((item, index) => {
        const q = Number(item.plannedQty);
        if (!Number.isFinite(q) || q <= 0) {
          itemErrors[index] = 'Số lượng giao đợt này phải > 0.';
        }
      });

      if (Object.keys(itemErrors).length > 0) {
        errors.itemErrors = itemErrors;
      }
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
};

/**
 * Validate Biểu mẫu Lập Phiếu chi tiền (Payment Voucher Form Validation)
 */
export const validatePaymentVoucherForm = (form) => {
  const errors = {};
  const isCashIn = form.flowType === 'CASH_IN';

  // 1. Hạng mục thu / chi
  if (!form.category) {
    errors.category = isCashIn
      ? 'Vui lòng chọn Hạng mục thu tiền.'
      : 'Vui lòng chọn Hạng mục chi phí.';
  }

  // 2. Lý do thu / chi
  if (!form.paymentReason || !form.paymentReason.trim()) {
    errors.paymentReason = isCashIn
      ? 'Vui lòng nhập Lý do thu / Nội dung nộp tiền.'
      : 'Vui lòng nhập Lý do chi / Nội dung thanh toán.';
  } else if (form.paymentReason.trim().length < 5) {
    errors.paymentReason = isCashIn
      ? 'Lý do thu phải có độ dài tối thiểu 5 ký tự.'
      : 'Lý do chi phải có độ dài tối thiểu 5 ký tự.';
  }

  // 3. Số tiền thu / chi
  const amount = Number(form.amount);
  if (form.amount === '' || form.amount === null || form.amount === undefined || Number.isNaN(amount)) {
    errors.amount = isCashIn
      ? 'Vui lòng nhập Số tiền thu.'
      : 'Vui lòng nhập Số tiền chi trả.';
  } else if (amount <= 0) {
    errors.amount = isCashIn
      ? 'Số tiền thu phải lớn hơn 0 VND.'
      : 'Số tiền chi trả phải lớn hơn 0 VND.';
  }

  // 4. Đối tượng nộp tiền / thụ hưởng
  if (!form.recipient?.name || !form.recipient.name.trim()) {
    errors.recipientName = isCashIn
      ? 'Vui lòng nhập Tên người / Đơn vị nộp tiền.'
      : 'Vui lòng nhập Tên người / Đơn vị nhận tiền.';
  }
  if (form.recipient?.phone && String(form.recipient.phone).trim()) {
    const phoneErr = validateVnPhone(form.recipient.phone, {
      required: false,
      allowHotline: true,
      label: 'Số điện thoại liên hệ',
    });
    if (phoneErr) {
      errors.recipientPhone = phoneErr;
    }
  }

  // 5. Phương thức thanh toán & Thông tin ngân hàng
  if (!form.paymentMethod) {
    errors.paymentMethod = 'Vui lòng chọn Phương thức thanh toán.';
  } else if (form.paymentMethod === 'BANK_TRANSFER') {
    if (!form.bankInfo?.bankName || !form.bankInfo.bankName.trim()) {
      errors.bankName = isCashIn
        ? 'Vui lòng nhập Tên ngân hàng nhận tiền của Công ty.'
        : 'Vui lòng nhập Tên ngân hàng nhận tiền.';
    } else if (form.bankInfo.bankName.trim().length < 2 || form.bankInfo.bankName.trim().length > 120) {
      errors.bankName = 'Tên ngân hàng phải từ 2 đến 120 ký tự.';
    }
    const accErr = validateBankAccountNo(form.bankInfo?.accountNo, {
      required: true,
      label: isCashIn ? 'Số tài khoản ngân hàng nhận tiền' : 'Số tài khoản ngân hàng',
    });
    if (accErr) {
      errors.accountNo = accErr;
    }
    if (!form.bankInfo?.accountHolder || !form.bankInfo.accountHolder.trim()) {
      errors.accountHolder = isCashIn
        ? 'Vui lòng nhập Tên chủ tài khoản nhận tiền.'
        : 'Vui lòng nhập Tên chủ tài khoản ngân hàng.';
    } else if (form.bankInfo.accountHolder.trim().length < 2 || form.bankInfo.accountHolder.trim().length > 120) {
      errors.accountHolder = 'Tên chủ tài khoản phải từ 2 đến 120 ký tự.';
    }
  } else if (form.bankInfo?.accountNo && String(form.bankInfo.accountNo).trim()) {
    const accErr = validateBankAccountNo(form.bankInfo.accountNo, {
      required: false,
      label: 'Số tài khoản ngân hàng',
    });
    if (accErr) {
      errors.accountNo = accErr;
    }
  }

  // 6. Ràng buộc theo Hạng mục
  if (!isCashIn && form.category === 'SUPPLIER_PAYMENT') {
    if (!form.supplierId) {
      errors.supplierId = 'Vui lòng chọn Nhà cung cấp thanh toán.';
    }
    if (form.installmentNumber !== null && form.installmentNumber !== undefined && form.installmentNumber !== '') {
      const num = Number(form.installmentNumber);
      if (!Number.isInteger(num) || num < 0) {
        errors.installmentNumber = 'Đợt thanh toán không hợp lệ.';
      }
    }
    if (Array.isArray(form.installmentNumbers)) {
      form.installmentNumbers.forEach((n) => {
        const num = Number(n);
        if (!Number.isInteger(num) || num < 0) {
          errors.installmentNumber = 'Danh sách đợt thanh toán chứa giá trị không hợp lệ.';
        }
      });
    }
  }

  if (!isCashIn && form.category === 'CUSTOMER_REFUND') {
    if (!form.returnRequestId) {
      errors.returnRequestId = 'Vui lòng chọn Yêu cầu đổi trả hoàn tiền.';
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
};

export default {
  validateSupplierForm,
  validateContractForm,
  validateInboundPlanForm,
  validatePaymentVoucherForm,
};

