/*
 * File: SystemSetting.model.js
 * Author: Duy Anh
 * Date: 2026-10-26
 * Description: Defines persisted system configuration entries. Records setting values and the operational metadata needed to manage them.
 */
import mongoose from 'mongoose';
import baseSchemaPlugin from './plugins/baseSchema.plugin.js';

const { Schema } = mongoose;

/** Lưu một cấu hình toàn hệ thống theo khóa GLOBAL_CONFIG, gồm các ngưỡng nghiệp vụ và thiết lập tích hợp do Owner quản lý. */
const systemSettingSchema = new Schema(
  {
    settingKey: { type: String, default: 'GLOBAL_CONFIG', unique: true },
    // Nguyễn Ngọc Huy-HE171157, 30-10-2026: OWNER-EXT-02..05 - Phiên bản chặn ghi đè cấu hình vừa được người khác sửa.
    revision: { type: Number, default: 0, min: 0 },
    // Ngưỡng mặc định là 2 m, dùng để phân loại vải dư theo GBR-09 của Report 3.
    defaultFabricLeftoverThresholdMeters: { type: Number, default: 2.0, min: 0.01, max: 10000 },
    // [BR: GBR-14] Schema chỉ chấp nhận mức phụ phí lỗi khách 10%.
    returnSurchargePercent: { type: Number, default: 10, enum: [10] },
    // Phí vận chuyển chiều hàng hoàn về kho (đơn đổi & đơn trả), mặc định 19.000đ/đơn.
    returnInboundShippingFee: { type: Number, default: 19000, min: 0, max: 1e7 },
    // Thời hạn cho phép khách hàng gửi yêu cầu đổi/trả hàng (ngày kể từ khi giao thành công).
    returnWindowDays: { type: Number, default: 7, min: 1, max: 365 },
    returnPolicyNotes: { type: String, default: '', maxlength: 2000 },
    // Hai ngưỡng là đầu vào phân cấp phê duyệt chênh lệch theo GBR-22 của Report 3.
    minorStocktakeVarianceLimitQty: { type: Number, default: 5, min: 0, max: 1e9 },
    minorStocktakeVarianceLimitValue: { type: Number, default: 1000000, min: 0, max: 1e12 },
    defaultFifoAgingAlertDays: { type: Number, default: 60, min: 1, max: 3650 },
    integrations: {
      facebookPageId: String,
      // OWNER-EXT-02: Khóa được mã hóa và không được lấy theo truy vấn thông thường.
      facebookVerifyToken: { type: String, select: false },
      facebookPageAccessToken: { type: String, select: false },
      ghnToken: { type: String, select: false },
      ghnShopId: { type: Number, min: 1, max: 2147483647 },
      ghnEnabled: { type: Boolean, default: true },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { collection: 'system_settings' }
);

systemSettingSchema.plugin(baseSchemaPlugin);

const SystemSetting = mongoose.model('SystemSetting', systemSettingSchema);
export default SystemSetting;
