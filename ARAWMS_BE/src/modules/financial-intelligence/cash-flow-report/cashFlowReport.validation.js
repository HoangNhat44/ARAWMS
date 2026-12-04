import mongoose from 'mongoose';

const VALID_PERIODS = ['WEEK', 'MONTH', 'QUARTER', 'YEAR', 'CUSTOM'];

export const validateRealtimeQuery = (req, res, next) => {
  const { periodType = 'MONTH', fromDate, toDate } = req.query || {};
  const errors = [];

  if (!VALID_PERIODS.includes(periodType)) {
    errors.push(`Loại kỳ báo cáo (periodType) phải thuộc: ${VALID_PERIODS.join(', ')}.`);
  }

  if (periodType === 'CUSTOM') {
    if (!fromDate || !toDate) {
      errors.push('Khi chọn kỳ tùy chỉnh (CUSTOM), vui lòng nhập đầy đủ fromDate và toDate.');
    } else {
      const d1 = new Date(fromDate);
      const d2 = new Date(toDate);
      if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) {
        errors.push('Định dạng ngày fromDate hoặc toDate không hợp lệ.');
      } else if (d1 > d2) {
        errors.push('Ngày bắt đầu (fromDate) không được lớn hơn ngày kết thúc (toDate).');
      } else {
        const diffDays = Math.ceil((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
        if (diffDays > 366) {
          errors.push('Khoảng thời gian báo cáo tùy chỉnh tối đa 366 ngày.');
        }
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: errors[0],
      errors,
    });
  }

  next();
};

export const validateCreateCashFlowReport = (req, res, next) => {
  const { title, periodType = 'MONTH', fromDate, toDate, summary, accountantNote, status = 'SUBMITTED' } = req.body || {};
  const errors = [];

  if (!title || typeof title !== 'string' || title.trim().length < 5) {
    errors.push('Tiêu đề báo cáo dòng tiền (title) là bắt buộc và phải có ít nhất 5 ký tự.');
  } else if (title.trim().length > 200) {
    errors.push('Tiêu đề báo cáo tối đa 200 ký tự.');
  }

  if (!VALID_PERIODS.includes(periodType)) {
    errors.push(`Loại kỳ báo cáo (periodType) phải thuộc: ${VALID_PERIODS.join(', ')}.`);
  }

  if (periodType === 'CUSTOM') {
    if (!fromDate || !toDate) {
      errors.push('Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc cho kỳ tùy chỉnh.');
    } else {
      const d1 = new Date(fromDate);
      const d2 = new Date(toDate);
      if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d1 > d2) {
        errors.push('Khoảng thời gian fromDate - toDate không hợp lệ.');
      }
    }
  }

  if (summary !== undefined && typeof summary !== 'string') {
    errors.push('Tóm tắt báo cáo (summary) phải là chuỗi ký tự.');
  } else if (summary && summary.trim().length > 1000) {
    errors.push('Tóm tắt báo cáo tối đa 1000 ký tự.');
  }

  if (accountantNote !== undefined && typeof accountantNote !== 'string') {
    errors.push('Nhận xét & đề xuất kế toán (accountantNote) phải là chuỗi ký tự.');
  } else if (accountantNote && accountantNote.trim().length > 2000) {
    errors.push('Nhận xét & đề xuất kế toán tối đa 2000 ký tự.');
  }

  if (!['DRAFT', 'SUBMITTED'].includes(status)) {
    errors.push('Trạng thái tạo báo cáo chỉ chấp nhận DRAFT hoặc SUBMITTED.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: errors[0],
      errors,
    });
  }

  next();
};

export const validateReportIdParam = (req, res, next) => {
  if (!req.params.id || !mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: 'Mã định danh báo cáo dòng tiền không hợp lệ.',
    });
  }
  next();
};

export const validateReviewCashFlowReport = (req, res, next) => {
  const { comment } = req.body || {};
  if (comment !== undefined && typeof comment !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Nhận xét của Chủ cửa hàng (comment) phải là chuỗi ký tự.',
    });
  }
  if (comment && comment.trim().length > 2000) {
    return res.status(400).json({
      success: false,
      message: 'Nhận xét của Chủ cửa hàng tối đa 2000 ký tự.',
    });
  }
  next();
};
