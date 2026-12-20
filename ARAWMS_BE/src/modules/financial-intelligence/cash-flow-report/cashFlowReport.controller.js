import cashFlowReportService from './cashFlowReport.service.js';

export const getRealtimeCashFlowReport = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.getRealtimeCashFlowReport(req.query);
    return res.status(200).json({
      success: true,
      message: 'Lấy báo cáo dòng tiền thời gian thực thành công.',
      data,
    });
  } catch (err) {
    return next(err);
  }
};

export const listCashFlowReports = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.listCashFlowReports(req.query, req.user);
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    return next(err);
  }
};

export const getCashFlowReportById = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.getCashFlowReportById(req.params.id, req.user);
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    return next(err);
  }
};

export const createCashFlowReport = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.createCashFlowReport(req.body, req.user?._id);
    return res.status(201).json({
      success: true,
      message:
        data.status === 'SUBMITTED'
          ? `Đã chốt và gửi báo cáo dòng tiền [${data.code}] lên Chủ cửa hàng thành công.`
          : `Đã lưu nháp báo cáo dòng tiền [${data.code}] thành công.`,
      data,
    });
  } catch (err) {
    return next(err);
  }
};

export const submitCashFlowReport = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.submitCashFlowReport(req.params.id, req.user?._id);
    return res.status(200).json({
      success: true,
      message: `Đã gửi báo cáo dòng tiền [${data.code}] lên Chủ cửa hàng thành công.`,
      data,
    });
  } catch (err) {
    return next(err);
  }
};

export const reviewCashFlowReport = async (req, res, next) => {
  try {
    const data = await cashFlowReportService.reviewCashFlowReport(req);
    return res.status(200).json({
      success: true,
      message: `Đã xác nhận xem báo cáo dòng tiền [${data.code}].`,
      data,
    });
  } catch (err) {
    return next(err);
  }
};
