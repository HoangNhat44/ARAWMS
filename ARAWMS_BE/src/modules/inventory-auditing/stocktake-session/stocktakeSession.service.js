/*
 * File: stocktakeSession.service.js
 * Mô tả: UC-068, UC-069, UC-070 - Nghiệp vụ tạo / cập nhật / xem lịch và phiên kiểm kê kho của Quản lý kho.
 * UC-068, UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Tự sinh phiên kiểm kê từ lịch định kỳ (UC-068); chỉ sửa / hủy phiên khi chưa tới giờ
 * bắt đầu kiểm, sửa lịch thì sinh lại các phiên sắp tới, tiếp tục lịch thì sinh ngay phiên (UC-069).
 */
import mongoose from 'mongoose';
import CounterSequence from '../../../models/CounterSequence.model.js';
import StocktakeSchedule from '../../../models/StocktakeSchedule.model.js';
import StocktakeSession from '../../../models/StocktakeSession.model.js';
import WarehouseLocation from '../../../models/WarehouseLocation.model.js';
import WarehouseLayout from '../../../models/WarehouseLayout.model.js';
import RawMaterial from '../../../models/RawMaterial.model.js';
import Sku from '../../../models/Sku.model.js';
import { notifyStocktakeScheduled, publishStocktakeChanged } from './stocktakeNotice.service.js';
import { autoCloseExpiredStocktakeSessions } from '../../../common/services/stocktakeExpiry.service.js';
import { createNotification } from '../../notifications/notification.service.js';
import User from '../../../models/User.model.js';

// Các trường cấu hình của lịch định kỳ mà form sửa lịch được phép đổi.
const SCHEDULE_FIELDS = ['name', 'warehouseType', 'scopeType', 'zoneCode', 'rackId', 'itemType', 'itemId', 'recurrence',
  'weekday', 'monthDay', 'monthEnd', 'quarterMonth', 'startDate', 'endDate', 'startTime', 'endTime',
  'inspectorId', 'approverId', 'hideSystemQty', 'instructions'];

// Các hàm tiện ích: ném lỗi khi điều kiện sai, chuyển id thành chuỗi
const fail = (ok, message, code = 'INVALID_INPUT', status = 400) => { if (!ok) throw Object.assign(new Error(message), { code, status }); };
const id = (value) => String(value || '');
// SKU đã ngừng bán vẫn có thể còn hàng thật (ví dụ hàng hoàn nhập lại), nên vẫn phải kiểm kê được.
const COUNTABLE_SKU = { isDeleted: { $ne: true }, $or: [{ isActive: true }, { onHandQty: { $gt: 0 } }] };
// Kiểm tra người dùng có phải Chủ cửa hàng / Quản lý kho; đổi giá trị thành Date; lấy ngày hôm nay theo giờ VN
const managers = (user) => [user?.roleCode, ...(user?.roles || [])].some((role) => ['OWNER', 'WAREHOUSE_MANAGER'].includes(role));
const asDate = (value) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date; };
const todayInBangkok = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
// Kiểm tra dữ liệu lịch kiểm kê (tên, khung giờ, phạm vi, người kiểm, lặp lại...)
function validate(input, { allowUnchangedPastStart = false } = {}) {
  fail(String(input.name || '').trim().length >= 2, 'Nhập tên lệnh kiểm kê');
  fail(['RAW_MATERIAL', 'FINISHED_GOODS'].includes(input.warehouseType) ||
    (input.scopeType === 'WAREHOUSE' && input.warehouseType === 'ALL'), 'Chọn nhóm hàng');
  fail(['WAREHOUSE', 'ZONE', 'RACK', 'ITEM'].includes(input.scopeType), 'Chọn phạm vi kiểm');
  fail(input.scopeType !== 'ZONE' || String(input.zoneCode || '').trim(), 'Chọn khu cần kiểm kê');
  fail(input.scopeType !== 'RACK' || mongoose.isValidObjectId(input.rackId), 'Chọn kệ cần kiểm kê');
  fail(input.scopeType !== 'ITEM' || mongoose.isValidObjectId(input.itemId), 'Chọn mặt hàng cần kiểm kê');
  fail(['ONCE', 'WEEKLY', 'MONTHLY', 'QUARTERLY'].includes(input.recurrence), 'Chọn thời gian kiểm');
  fail(input.recurrence !== 'WEEKLY' || Number.isInteger(Number(input.weekday)) && input.weekday >= 0 && input.weekday <= 6, 'Chọn thứ trong tuần');
  if (input.recurrence === 'MONTHLY') {
    const hasMonthDay = input.monthDay !== undefined && input.monthDay !== null && String(input.monthDay).trim() !== '';
    const monthDayNum = Number(input.monthDay);
    fail(
      (input.monthEnd === true && !hasMonthDay) ||
      (hasMonthDay && Number.isInteger(monthDayNum) && monthDayNum >= 1 && monthDayNum <= 31),
      'Ngày trong tháng phải là số nguyên từ 1 đến 31'
    );
  }
  fail(input.recurrence !== 'QUARTERLY' || [1, 2, 3].includes(Number(input.quarterMonth)), 'Chọn tháng trong quý');
  const startDate = asDate(input.startDate);
  fail(startDate && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.startTime || ''), 'Chọn ngày bắt đầu và giờ');
  const startDateValue = String(input.startDate || '').slice(0, 10);
  fail(allowUnchangedPastStart || startDateValue >= todayInBangkok(), 'Ngày bắt đầu không được ở trong quá khứ');
  const endDate = input.endDate ? asDate(input.endDate) : undefined;
  fail(!input.endDate || endDate && endDate >= startDate, 'Ngày kết thúc phải sau ngày bắt đầu');
  // Khung giờ kiểm chính xác (vd 07:30 – 09:30) trong cùng ngày; durationHours chỉ còn là giá trị suy ra.
  // Dữ liệu/lịch cũ không có endTime thì vẫn dùng durationHours.
  let durationHours;
  let endTime;
  if (input.endTime) {
    endTime = String(input.endTime);
    fail(/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime), 'Chọn giờ kết thúc');
    // Đổi "HH:mm" thành số phút trong ngày
    const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const span = minutes(endTime) - minutes(input.startTime);
    fail(span >= 15, 'Giờ kết thúc phải sau giờ bắt đầu ít nhất 15 phút (trong cùng ngày)');
    durationHours = span / 60;
  } else {
    durationHours = Number(input.durationHours || 2);
    fail(Number.isFinite(durationHours) && durationHours >= 1 && durationHours <= 72, 'Hạn hoàn thành từ 1 đến 72 giờ');
  }
  fail(mongoose.isValidObjectId(input.inspectorId) && mongoose.isValidObjectId(input.approverId), 'Chọn người kiểm và người duyệt');
  fail(String(input.inspectorId) !== String(input.approverId), 'Người kiểm không được tự duyệt báo cáo');
  const config = { ...input };
  delete config.selectionMode;
  // Form luôn gửi rackId/itemId (là "" khi không dùng); chỉ giữ lại cho phạm vi có dùng tới,
  // nếu không "" sẽ lỗi khi ép kiểu ObjectId lúc lưu.
  config.rackId = input.scopeType === 'RACK' ? input.rackId : undefined;
  config.itemId = input.scopeType === 'ITEM' ? input.itemId : undefined;
  return { ...config, name: String(input.name).trim(), startDate, endDate, durationHours, endTime,
    itemType: input.warehouseType === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : input.warehouseType === 'FINISHED_GOODS' ? 'SKU' : 'MIXED',
    zoneCode: String(input.zoneCode || '').trim().toUpperCase(), instructions: String(input.instructions || '').trim().slice(0, 1000) };
}
// Xác định phạm vi kiểm kê (cả kho / một kệ / một mặt hàng) và kiểm tra tồn tại
async function resolveScope(input) {
  const query = { warehouseType: input.warehouseType === 'ALL'
    ? { $in: ['RAW_MATERIAL', 'FINISHED_GOODS'] } : input.warehouseType, isDeleted: { $ne: true } };
  if (input.scopeType === 'ZONE') query.zoneCode = input.zoneCode;
  if (input.scopeType === 'RACK') query.rackCode = input.rackCode;
  if (input.scopeType === 'ITEM') {
    fail(mongoose.isValidObjectId(input.itemId), 'Chọn mặt hàng');
    const exists = input.warehouseType === 'RAW_MATERIAL'
      ? await RawMaterial.exists({ _id: input.itemId, isActive: true, isDeleted: { $ne: true } })
      : await Sku.exists({ _id: input.itemId, ...COUNTABLE_SKU });
    fail(exists, 'Mặt hàng không hoạt động hoặc không tồn tại');
    return [];
  }
  if (input.scopeType === 'RACK') fail(mongoose.isValidObjectId(input.rackId), 'Chọn kệ');
  if (input.scopeType === 'RACK') {
    const layout = await WarehouseLayout.findOne({ warehouseType: 'FINISHED_GOODS' }).lean();
    const rack = layout?.active?.racks?.find((entry) => id(entry.id) === id(input.rackId));
    fail(rack && rack.status === 'ACTIVE', 'Kệ không hoạt động');
    fail(String(input.zoneCode || '').toUpperCase() === rack.zoneCode, 'Kệ không thuộc khu đã chọn; hãy tải lại cấu hình kho');
    query.zoneCode = rack.zoneCode; query.rackCode = rack.code;
  }
  const locations = await WarehouseLocation.find(query).select('_id zoneCode rackCode status layoutBin isSystemUnplaced').lean();
  fail(locations.length > 0, 'Phạm vi không có vị trí trong kho');
  return locations.map((location) => location._id);
}
// Lấy danh sách người dùng đang hoạt động theo vai trò
async function peopleByRoles(roleCodes) {
  return User.find({ status: 'ACTIVE', isDeleted: { $ne: true }, roleCode: { $in: roleCodes } })
    .select('fullName employeeCode roleCode').sort({ fullName: 1 }).lean();
}
// Dữ liệu chọn lựa cho form tạo kiểm kê (kho, kệ, mặt hàng, người kiểm, người duyệt)
export async function stocktakeOptions() {
  const [locations, inspectors, approvers, materials, skus, layout] = await Promise.all([
    WarehouseLocation.find({ warehouseType: { $in: ['RAW_MATERIAL', 'FINISHED_GOODS'] }, isDeleted: { $ne: true }, isSystemUnplaced: { $ne: true }, status: { $in: ['ACTIVE', 'FULL', 'MAINTENANCE', 'LOCKED'] } }).select('warehouseType zoneCode rackCode locationCode layoutBin status').sort({ warehouseType: 1, zoneCode: 1, rackCode: 1 }).lean(),
    peopleByRoles(['GARMENT_TECHNICIAN']), peopleByRoles(['WAREHOUSE_MANAGER', 'OWNER']),
    RawMaterial.find({ isActive: true, isDeleted: { $ne: true } }).select('materialCode materialName unit color imageUrl images').sort({ materialCode: 1 }).lean(),
    Sku.find(COUNTABLE_SKU).select('skuCode productName color size isActive').sort({ skuCode: 1 }).lean(),
    WarehouseLayout.find({ warehouseType: 'FINISHED_GOODS' }).select('active.racks active.bins active.zones').lean(),
  ]);
  // Lựa chọn kho lấy từ các vị trí thật đang hoạt động; lựa chọn kệ cũng phải có trong sơ đồ kho đang công bố.
  const locationById = new Map(locations.map((location) => [id(location._id), location]));
  const rackLocationKeys = new Set((layout || []).flatMap((item) => (item.active?.bins || []).flatMap((bin) => {
    const location = locationById.get(id(bin.id));
    return location ? [`${id(bin.rackId)}:${location.warehouseType}`] : [];
  })));
  const racks = (layout || []).flatMap((item) => item.active?.racks || [])
    .filter((rack) => rack.status === 'ACTIVE')
    .map((rack) => ({ ...rack, warehouseType: ['RAW_MATERIAL', 'FINISHED_GOODS'].find((type) => rackLocationKeys.has(`${id(rack.id)}:${type}`)) }))
    .filter((rack) => rack.warehouseType);
  const warehouseNames = { RAW_MATERIAL: 'Kho nguyên phụ liệu', FINISHED_GOODS: 'Kho thành phẩm' };
  const warehouses = [...new Set(locations.map((location) => location.warehouseType))]
    .map((code) => ({ code, name: warehouseNames[code] || code }));
  return { warehouses, locations, inspectors, approvers, materials, skus, racks };
}
// Kiểm tra người kiểm và người duyệt được giao có đúng vai trò và đang hoạt động
async function validateAssignees(config) {
  const people = await User.find({ _id: { $in: [config.inspectorId, config.approverId] },
    status: 'ACTIVE', isDeleted: { $ne: true } }).select('_id roleCode').lean();
  const inspector = people.find((person) => id(person._id) === id(config.inspectorId));
  const approver = people.find((person) => id(person._id) === id(config.approverId));
  fail(inspector?.roleCode === 'GARMENT_TECHNICIAN', 'Người kiểm kê phải là nhân viên kỹ thuật xưởng đang hoạt động');
  fail(['WAREHOUSE_MANAGER', 'OWNER'].includes(approver?.roleCode), 'Người duyệt phải là quản lý kho hoặc Owner đang hoạt động');
  return config;
}
// UC-070 - Xem danh sách lịch và phiên kiểm kê
export async function listStocktake(query = {}) {
  await autoCloseExpiredStocktakeSessions();
  const [sessions, schedules] = await Promise.all([
    // UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Bỏ các phiên đã xóa mềm (phiên tự sinh bị thay khi sửa lịch định kỳ)
    StocktakeSession.find({ isDeleted: { $ne: true }, ...(query.tab === 'reports' ? { status: { $nin: ['WAITING', 'FROZEN_COUNTING'] } } : {}) }).sort({ scheduledAt: -1, createdAt: -1 }).limit(300).populate('inspectorId', 'fullName employeeCode').lean(),
    StocktakeSchedule.find({}).sort({ createdAt: -1 }).populate('inspectorId approverId', 'fullName employeeCode').lean(),
  ]);
  return { sessions, schedules };
}
// Tạo một phiên kiểm kê từ cấu hình (có thể thuộc một lịch định kỳ)
async function addSession(config, scheduleId = null, occurrenceKey = null) {
  const scopeLocationIds = await resolveScope(config);
  const scheduledAt = new Date(`${new Date(config.startDate).toISOString().slice(0, 10)}T${config.startTime}:00+07:00`);
  const sessionCode = await CounterSequence.getNextSequence('STOCKTAKE_SESSION', 'KK', 6);
  const createdSession = await StocktakeSession.create({ sessionCode, name: config.name, scheduleId, occurrenceKey,
    warehouseType: config.warehouseType, scopeType: config.scopeType, zoneCode: config.zoneCode,
    rackId: config.rackId, itemType: config.itemType, itemId: config.itemId,
    scopeLocationIds, createdByManagerId: config.createdByUserId, inspectorId: config.inspectorId,
    approverId: config.approverId, instructions: config.instructions, scheduledAt,
    dueAt: new Date(scheduledAt.getTime() + config.durationHours * 3600000),
    status: 'WAITING', totalItemsExpected: 0 });
  // Chỉ đóng băng các ô kệ thuộc phạm vi phiên khi đã tới giờ bắt đầu kiểm kê (tránh khóa kho sớm nhiều ngày trước lịch hẹn)
  if (scheduledAt <= new Date()) {
    const freezeFilter = scopeLocationIds.length > 0
      ? { _id: { $in: scopeLocationIds }, isDeleted: { $ne: true } }
      : {
          ...(config.warehouseType !== 'ALL' ? { warehouseType: config.warehouseType } : {}),
          isDeleted: { $ne: true },
        };
    await WarehouseLocation.updateMany(freezeFilter, { $set: { isFrozenForStocktake: true } });
  }
  return createdSession;
}
// UC-068 - Tạo lệnh kiểm kê: một lần (tạo phiên ngay) hoặc lịch định kỳ
export async function createStocktake(input, user) {
  fail(managers(user), 'Chỉ quản lý kho được tạo lệnh', 'FORBIDDEN', 403);
  const config = await validateAssignees(validate(input));
  config.createdByUserId = user._id;
  if (config.recurrence === 'ONCE') {
    const scheduledAt = new Date(`${new Date(config.startDate).toISOString().slice(0, 10)}T${config.startTime}:00+07:00`);
    fail(scheduledAt.getTime() + config.durationHours * 3600000 > Date.now(), 'Khung giờ kiểm kê đã qua, hãy chọn giờ khác');
    const session = await addSession(config);
    await notifyStocktakeScheduled(session, user);
    return { session };
  }
  const schedule = await StocktakeSchedule.create({ ...config, createdByUserId: user._id, status: 'ACTIVE' });
  // UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Sinh ngay phiên cho các lần kiểm trong 7 ngày tới của lịch mới
  await generateScheduledSessions({ _id: schedule._id });
  return { schedule };
}
// UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Cập nhật khung giờ / cấu hình lịch kiểm kê định kỳ; các phiên đã sinh sẵn mà chưa tới giờ được sinh lại theo cấu hình mới
export async function setStocktakeSchedule(idValue, input, user) {
  fail(managers(user), 'Chỉ quản lý kho được sửa lịch', 'FORBIDDEN', 403);
  const existing = await StocktakeSchedule.findById(idValue);
  fail(existing, 'Không tìm thấy lịch kiểm kê', 'SCHEDULE_NOT_FOUND', 404);
  fail(Number(input.version) === existing.version, 'Lịch đã thay đổi, hãy tải lại', 'VERSION_CONFLICT', 409);
  fail(existing.status !== 'CANCELLED', 'Lịch đã hủy, không sửa được', 'SCHEDULE_CANCELLED', 409);
  // Chỉ nhận các trường cấu hình lịch; trạng thái, version, người tạo… không được sửa qua form.
  const editable = Object.fromEntries(SCHEDULE_FIELDS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]));
  const base = existing.toObject();
  const merged = { ...Object.fromEntries(SCHEDULE_FIELDS.map((key) => [key, base[key]])), ...editable };
  if (base.startDate && !(input.startDate)) merged.startDate = base.startDate.toISOString().slice(0, 10);
  // Lịch cũ không có giờ kết thúc thì vẫn dùng thời lượng đã lưu.
  if (!merged.endTime) merged.durationHours = base.durationHours;
  const existingStartDate = existing.startDate?.toISOString().slice(0, 10);
  // Lệnh một lần được tạo thẳng thành phiên; lịch định kỳ không được đổi thành "một lần".
  fail(merged.recurrence !== 'ONCE', 'Lịch định kỳ phải chọn hằng tuần, hằng tháng hoặc mỗi quý');
  const config = await validateAssignees(validate(merged, {
    allowUnchangedPastStart: String(merged.startDate).slice(0, 10) === existingStartDate,
  }));
  const update = Object.fromEntries([...SCHEDULE_FIELDS, 'durationHours'].filter((key) => config[key] !== undefined).map((key) => [key, config[key]]));
  // Trường bỏ trống (ngày ngừng lịch, kệ/khu không còn dùng cho phạm vi mới) phải được xóa khỏi lịch.
  const unset = Object.fromEntries(['endDate', 'rackId', 'itemId', 'endTime'].filter((key) => config[key] === undefined).map((key) => [key, 1]));
  const result = await StocktakeSchedule.findOneAndUpdate({ _id: idValue, version: existing.version, status: { $ne: 'CANCELLED' } },
    { $set: { ...update, version: existing.version + 1 }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { new: true, runValidators: true });
  fail(result, 'Lịch đã thay đổi, hãy tải lại', 'VERSION_CONFLICT', 409);
  // UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Phiên đã sinh từ lịch mà còn chờ và chưa tới giờ: hủy, xóa mềm và bỏ occurrenceKey để sinh lại theo cấu hình mới;
  // phiên đã tới giờ hoặc đã kiểm giữ nguyên.
  const pendingSessions = await StocktakeSession.find({
    scheduleId: result._id,
    status: 'WAITING',
    scheduledAt: { $gt: new Date() },
  }).select('_id warehouseType scopeLocationIds').lean();

  await StocktakeSession.updateMany({ scheduleId: result._id, status: 'WAITING', scheduledAt: { $gt: new Date() } },
    { $set: { status: 'CANCELLED', isDeleted: true, deletedAt: new Date() }, $unset: { occurrenceKey: 1 } });

  for (const cancelledSess of pendingSessions) {
    const otherActive = await StocktakeSession.exists({
      _id: { $ne: cancelledSess._id },
      status: { $in: ['WAITING', 'FROZEN_COUNTING'] },
      ...(cancelledSess.warehouseType !== 'ALL' ? { warehouseType: { $in: [cancelledSess.warehouseType, 'ALL'] } } : {}),
      isDeleted: { $ne: true },
    });
    if (!otherActive) {
      const unfreezeFilter = Array.isArray(cancelledSess.scopeLocationIds) && cancelledSess.scopeLocationIds.length > 0
        ? { _id: { $in: cancelledSess.scopeLocationIds } }
        : {
            ...(cancelledSess.warehouseType !== 'ALL' ? { warehouseType: cancelledSess.warehouseType } : {}),
            isFrozenForStocktake: true,
          };
      await WarehouseLocation.updateMany(unfreezeFilter, { $set: { isFrozenForStocktake: false } });
    }
  }
  await generateScheduledSessions({ _id: result._id });
  return result;
}
// UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Đổi trạng thái lịch kiểm kê (tạm dừng / tiếp tục / hủy); tiếp tục lịch thì sinh ngay phiên cho 7 ngày tới
export async function pauseStocktakeSchedule(idValue, input, user) {
  fail(managers(user), 'Chỉ quản lý kho được đổi trạng thái lịch', 'FORBIDDEN', 403);
  fail(['ACTIVE', 'PAUSED', 'CANCELLED'].includes(input.status), 'Trạng thái lịch không hợp lệ');
  // Lịch đã hủy là trạng thái cuối, không tiếp tục hay tạm dừng lại được.
  const result = await StocktakeSchedule.findOneAndUpdate({ _id: idValue, version: Number(input.version), status: { $ne: 'CANCELLED' } },
    { $set: { status: input.status }, $inc: { version: 1 } }, { new: true });
  fail(result, 'Lịch đã thay đổi hoặc đã hủy, hãy tải lại', 'VERSION_CONFLICT', 409);
  // UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Lịch được tiếp tục: sinh ngay phiên cho các lần kiểm trong 7 ngày tới; tạm dừng/hủy thì hủy các phiên WAITING tương lai và mở khóa ô kệ
  if (result.status === 'ACTIVE') {
    await generateScheduledSessions({ _id: result._id });
  } else if (['PAUSED', 'CANCELLED'].includes(result.status)) {
    const now = new Date();
    const futureSessions = await StocktakeSession.find({
      scheduleId: result._id,
      status: 'WAITING',
      scheduledAt: { $gt: now },
      isDeleted: { $ne: true },
    }).select('_id warehouseType scopeLocationIds').lean();

    if (futureSessions.length > 0) {
      const futureIds = futureSessions.map((s) => s._id);
      await StocktakeSession.updateMany(
        { _id: { $in: futureIds } },
        { $set: { status: 'CANCELLED' } }
      );
      const otherActive = await StocktakeSession.exists({
        _id: { $nin: futureIds },
        isDeleted: { $ne: true },
        $and: [
          {
            $or: [
              { status: 'FROZEN_COUNTING' },
              { status: 'WAITING', $or: [{ scheduledAt: null }, { scheduledAt: { $lte: now } }] },
            ],
          },
          { $or: [{ dueAt: null }, { dueAt: { $gt: now } }] },
        ],
        ...(result.warehouseType !== 'ALL' ? { warehouseType: { $in: [result.warehouseType, 'ALL'] } } : {}),
      });
      if (!otherActive) {
        const locIds = futureSessions.flatMap((s) => s.scopeLocationIds || []);
        const unfreezeFilter = {
          isFrozenForStocktake: true,
          isDeleted: { $ne: true },
          ...(locIds.length > 0
            ? { _id: { $in: locIds } }
            : result.warehouseType !== 'ALL'
              ? { warehouseType: result.warehouseType }
              : {}),
        };
        await WarehouseLocation.updateMany(unfreezeFilter, { $set: { isFrozenForStocktake: false } });
      }
    }
  }
  return result;
}

/** Ngày (YYYY-MM-DD) và giờ (HH:mm) theo giờ Việt Nam của một thời điểm. */
const vnParts = (date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

/**
 * UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Phiên còn sửa / hủy được không: đang chờ thực hiện (WAITING) và chưa tới giờ bắt đầu kiểm (scheduledAt).
 * Tới giờ bắt đầu thì phiên coi như đang thực hiện, kể cả khi nhân viên kỹ thuật chưa quét kệ nào.
 */
export const isSessionEditable = (session, now = new Date()) =>
  session?.status === 'WAITING' && Boolean(session.scheduledAt) && new Date(session.scheduledAt) > now;

/**
 * UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Sửa một phiên kiểm kê chưa tới giờ thực hiện: tên, phạm vi, ngày, khung giờ, người kiểm, người duyệt, hướng dẫn.
 * Các bước xử lý:
 *  1. Kiểm tra quyền, phiên tồn tại, phiên đang chờ và chưa tới giờ bắt đầu (isSessionEditable), dữ liệu chưa bị người khác sửa.
 *  2. Kiểm tra dữ liệu như khi tạo lệnh (UC-068); giữ nguyên ngày cũ thì cho phép dù ngày đó đã qua.
 *  3. Tính lại danh sách vị trí trong phạm vi và khung giờ (scheduledAt, dueAt).
 *  4. Lưu có điều kiện (vẫn WAITING, chưa tới giờ, cùng updatedAt) rồi gửi lịch mới cho nhân viên kỹ thuật và nhân viên kho.
 */
export async function updateStocktakeSession(idValue, input, user) {
  fail(managers(user), 'Chỉ quản lý kho được sửa phiên kiểm kê', 'FORBIDDEN', 403);
  fail(mongoose.isValidObjectId(idValue), 'Phiên kiểm kê không hợp lệ');
  const existing = await StocktakeSession.findOne({ _id: idValue, isDeleted: { $ne: true } }).lean();
  fail(existing, 'Không tìm thấy phiên kiểm kê', 'SESSION_NOT_FOUND', 404);
  fail(existing.status === 'WAITING', 'Chỉ sửa được phiên chưa bắt đầu kiểm', 'SESSION_STARTED', 409);
  fail(isSessionEditable(existing), 'Phiên đã tới giờ thực hiện nên không sửa được nữa', 'SESSION_TIME_REACHED', 409);
  fail(input.updatedAt && new Date(input.updatedAt).getTime() === new Date(existing.updatedAt).getTime(),
    'Phiên kiểm kê đã thay đổi, hãy tải lại', 'VERSION_CONFLICT', 409);
  const original = vnParts(existing.scheduledAt);
  const config = await validateAssignees(validate({ ...input, recurrence: 'ONCE' }, {
    allowUnchangedPastStart: String(input.startDate || '').slice(0, 10) === original.date,
  }));
  const scopeLocationIds = await resolveScope(config);
  const scheduledAt = new Date(`${String(input.startDate).slice(0, 10)}T${config.startTime}:00+07:00`);
  const dueAt = new Date(scheduledAt.getTime() + config.durationHours * 3600000);
  fail(dueAt > new Date(), 'Khung giờ kiểm kê đã qua, hãy chọn giờ khác');
  const set = { name: config.name, warehouseType: config.warehouseType, scopeType: config.scopeType, zoneCode: config.zoneCode,
    itemType: config.itemType, scopeLocationIds, inspectorId: config.inspectorId, approverId: config.approverId,
    instructions: config.instructions, scheduledAt, dueAt };
  const unset = {};
  if (config.rackId) set.rackId = config.rackId; else unset.rackId = 1;
  if (config.itemId) set.itemId = config.itemId; else unset.itemId = 1;
  // UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Lưu chỉ khi phiên vẫn chờ, vẫn chưa tới giờ bắt đầu cũ và chưa bị người khác sửa
  const session = await StocktakeSession.findOneAndUpdate({ _id: idValue, status: 'WAITING', updatedAt: existing.updatedAt,
    scheduledAt: { $gt: new Date() } },
  { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true, runValidators: true });
  fail(session, 'Phiên kiểm kê đã thay đổi hoặc đã tới giờ thực hiện, hãy tải lại', 'VERSION_CONFLICT', 409);

  // Mở băng các ô kệ thuộc phạm vi cũ (nếu không còn phiên kiểm kê active khác) và đóng băng phạm vi mới
  const otherActiveOld = await StocktakeSession.exists({
    _id: { $ne: session._id },
    status: { $in: ['WAITING', 'FROZEN_COUNTING'] },
    ...(existing.warehouseType !== 'ALL' ? { warehouseType: { $in: [existing.warehouseType, 'ALL'] } } : {}),
    isDeleted: { $ne: true },
  });
  if (!otherActiveOld) {
    const oldUnfreezeFilter = Array.isArray(existing.scopeLocationIds) && existing.scopeLocationIds.length > 0
      ? { _id: { $in: existing.scopeLocationIds } }
      : {
          ...(existing.warehouseType !== 'ALL' ? { warehouseType: existing.warehouseType } : {}),
          isFrozenForStocktake: true,
        };
    await WarehouseLocation.updateMany(oldUnfreezeFilter, { $set: { isFrozenForStocktake: false } });
  }
  const newFreezeFilter = scopeLocationIds.length > 0
    ? { _id: { $in: scopeLocationIds }, isDeleted: { $ne: true } }
    : {
        ...(config.warehouseType !== 'ALL' ? { warehouseType: config.warehouseType } : {}),
        isDeleted: { $ne: true },
      };
  await WarehouseLocation.updateMany(newFreezeFilter, { $set: { isFrozenForStocktake: true } });

  // Gửi lại lịch mới cho nhân viên kỹ thuật được giao và nhân viên kho.
  await notifyStocktakeScheduled(session, user);
  return session;
}

/**
 * UC-069 - [CẬP NHẬT LỊCH KIỂM KÊ] Hủy một phiên kiểm kê chưa tới giờ thực hiện: chuyển phiên sang CANCELLED, báo cho nhân viên kỹ thuật
 * được giao (kèm lý do nếu có) và cập nhật realtime cho các màn hình kiểm kê.
 */
export async function cancelStocktakeSession(idValue, input, user) {
  fail(managers(user), 'Chỉ quản lý kho được hủy phiên kiểm kê', 'FORBIDDEN', 403);
  fail(mongoose.isValidObjectId(idValue), 'Phiên kiểm kê không hợp lệ');
  const existing = await StocktakeSession.findOne({ _id: idValue, isDeleted: { $ne: true } }).select('status scheduledAt').lean();
  fail(existing, 'Không tìm thấy phiên kiểm kê', 'SESSION_NOT_FOUND', 404);
  fail(existing.status === 'WAITING', 'Chỉ hủy được phiên chưa bắt đầu kiểm', 'SESSION_STARTED', 409);
  fail(isSessionEditable(existing), 'Phiên đã tới giờ thực hiện nên không hủy được nữa', 'SESSION_TIME_REACHED', 409);
  const session = await StocktakeSession.findOneAndUpdate({ _id: idValue, status: 'WAITING', scheduledAt: { $gt: new Date() } },
    { $set: { status: 'CANCELLED' } }, { new: true });
  fail(session, 'Phiên kiểm kê đã tới giờ thực hiện hoặc đã bắt đầu kiểm, hãy tải lại', 'VERSION_CONFLICT', 409);
  // Mở khóa các ô kệ trong phạm vi nếu không còn phiên kiểm kê nào khác đang mở cho loại kho này
  const otherActive = await StocktakeSession.exists({
    _id: { $ne: session._id },
    warehouseType: { $in: [session.warehouseType, 'ALL'] },
    status: { $in: ['WAITING', 'FROZEN_COUNTING'] },
    isDeleted: { $ne: true },
  });
  if (!otherActive) {
    const unfreezeFilter = Array.isArray(session.scopeLocationIds) && session.scopeLocationIds.length > 0
      ? { _id: { $in: session.scopeLocationIds }, isDeleted: { $ne: true } }
      : {
          ...(session.warehouseType !== 'ALL' ? { warehouseType: session.warehouseType } : {}),
          isDeleted: { $ne: true },
        };
    await WarehouseLocation.updateMany(unfreezeFilter, { $set: { isFrozenForStocktake: false } });
  }
  if (session.inspectorId) {
    await createNotification({ type: 'STOCKTAKE_SCHEDULED', priority: 'NORMAL', senderUserId: user?._id, senderRole: user?.roleCode,
      recipientRole: 'GARMENT_TECHNICIAN', recipientUserId: session.inspectorId, targetUrl: '/garment/stocktake-execution',
      title: `Đã hủy lịch kiểm kê ${session.sessionCode}`,
      message: `Quản lý kho đã hủy phiên kiểm kê ${session.sessionCode}${input.reason ? `. Lý do: ${String(input.reason).slice(0, 500)}` : ''}.`,
      metadata: { stocktakeSessionId: session._id, sessionCode: session.sessionCode } })
      .catch((error) => console.error('[stocktake] Không gửi được thông báo hủy:', error?.message));
  }
  publishStocktakeChanged(session, 'CANCELLED');
  return session;
}

/* ---------- UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Sinh phiên kiểm kê từ lịch định kỳ ---------- */

// UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Số ngày tới (tính cả hôm nay) mà lịch định kỳ được sinh sẵn phiên, để quản lý kịp sửa / hủy trước giờ kiểm.
const SCHEDULE_LEAD_DAYS = 7;
// UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Chu kỳ chạy sinh phiên trên server (15 phút).
const SCHEDULE_RUN_INTERVAL_MS = 15 * 60 * 1000;
/** Cộng n ngày vào ngày dạng YYYY-MM-DD. */
const addDays = (day, n) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
/** Số ngày của tháng chứa ngày YYYY-MM-DD. */
const daysInMonth = (day) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
/** Đổi "HH:mm" thành số phút trong ngày. */
const minutesOf = (time) => Number(String(time).slice(0, 2)) * 60 + Number(String(time).slice(3, 5));

/**
 * UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Lịch định kỳ có lần kiểm vào ngày day (YYYY-MM-DD, giờ Việt Nam) không.
 *  - Chỉ xét từ ngày áp dụng (startDate) tới ngày ngừng lịch (endDate) nếu có.
 *  - Hằng tuần: đúng thứ đã chọn (weekday, 0 = Chủ nhật).
 *  - Hằng tháng: đúng ngày đã chọn (monthDay); tháng không có ngày đó thì kiểm vào ngày cuối tháng nếu chọn monthEnd.
 *  - Mỗi quý: đúng tháng trong quý (quarterMonth: 1 đầu quý, 2 giữa quý, 3 cuối quý), vào cùng ngày trong tháng với
 *    ngày áp dụng; tháng ngắn hơn thì kiểm vào ngày cuối tháng.
 */
export function scheduleOccursOn(schedule, day) {
  const startDay = new Date(schedule.startDate).toISOString().slice(0, 10);
  if (day < startDay) return false;
  if (schedule.endDate && day > new Date(schedule.endDate).toISOString().slice(0, 10)) return false;
  const dayOfMonth = Number(day.slice(8, 10));
  const lastDay = daysInMonth(day);
  if (schedule.recurrence === 'WEEKLY') return new Date(`${day}T00:00:00Z`).getUTCDay() === Number(schedule.weekday);
  if (schedule.recurrence === 'MONTHLY') {
    const target = Number(schedule.monthDay) || lastDay;
    return target <= lastDay ? dayOfMonth === target : Boolean(schedule.monthEnd) && dayOfMonth === lastDay;
  }
  if (schedule.recurrence === 'QUARTERLY') {
    const monthInQuarter = ((Number(day.slice(5, 7)) - 1) % 3) + 1;
    const target = Math.min(Number(startDay.slice(8, 10)), lastDay);
    return monthInQuarter === Number(schedule.quarterMonth) && dayOfMonth === target;
  }
  return false;
}

/**
 * UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Sinh phiên kiểm kê (trạng thái chờ thực hiện) cho các lần kiểm của lịch định kỳ đang chạy trong 7 ngày tới.
 * Các bước xử lý cho từng lịch ACTIVE:
 *  1. Duyệt từng ngày từ hôm nay tới 7 ngày sau, chọn ngày có lần kiểm (scheduleOccursOn).
 *  2. Bỏ qua lần kiểm có khung giờ đã qua và lần kiểm đã có phiên (kể cả phiên đã bị quản lý hủy) theo occurrenceKey = ngày kiểm.
 *  3. Tạo phiên từ cấu hình lịch (phạm vi, khung giờ, người kiểm, người duyệt, hướng dẫn) và báo lịch cho
 *     nhân viên kỹ thuật được giao và nhân viên kho.
 *  4. Ghi lastGeneratedAt của lịch. Lỗi của một lịch (ví dụ phạm vi không còn vị trí) được ghi log, không chặn lịch khác.
 * @param {object} [filter] Giới hạn lịch cần xét (ví dụ { _id } khi vừa tạo / sửa / tiếp tục một lịch).
 * @returns {Promise<{created: number}>} Số phiên vừa tạo.
 */
export async function generateScheduledSessions(filter = {}, now = new Date()) {
  const schedules = await StocktakeSchedule.find({ ...filter, status: 'ACTIVE', isDeleted: { $ne: true } }).lean();
  const today = vnParts(now).date;
  let created = 0;
  for (const schedule of schedules) {
    // Lịch có giờ kết thúc thì thời lượng suy ra từ khung giờ; lịch cũ dùng durationHours đã lưu.
    const durationHours = schedule.endTime
      ? (minutesOf(schedule.endTime) - minutesOf(schedule.startTime)) / 60 : schedule.durationHours;
    for (let offset = 0; offset <= SCHEDULE_LEAD_DAYS; offset += 1) {
      const day = addDays(today, offset);
      if (!scheduleOccursOn(schedule, day)) continue;
      const scheduledAt = new Date(`${day}T${schedule.startTime}:00+07:00`);
      if (scheduledAt.getTime() + durationHours * 3600000 <= now.getTime()) continue;
      if (await StocktakeSession.exists({ scheduleId: schedule._id, occurrenceKey: day })) continue;
      try {
        const session = await addSession({ ...schedule, startDate: day, durationHours }, schedule._id, day);
        created += 1;
        const creator = await User.findById(schedule.createdByUserId).select('_id roleCode fullName').lean();
        await notifyStocktakeScheduled(session, creator);
      } catch (error) {
        // Hai lần chạy cùng lúc cùng tạo một lần kiểm: index unique chặn bản thứ hai.
        if (error?.code === 11000) continue;
        console.error(`[stocktake] Không sinh được phiên cho lịch ${schedule.name} ngày ${day}:`, error?.message);
      }
    }
    await StocktakeSchedule.updateOne({ _id: schedule._id }, { $set: { lastGeneratedAt: now } });
  }
  return { created };
}

/** UC-068 - [CẬP NHẬT LỊCH KIỂM KÊ] Chạy sinh phiên từ lịch định kỳ ngay khi server khởi động và sau đó mỗi 15 phút; đồng thời tự động kết thúc các đợt kiểm kê quá hạn mỗi 1 phút. */
export function startStocktakeScheduleRunner() {
  const runSchedule = () => generateScheduledSessions()
    .catch((error) => console.error('[stocktake] Lỗi sinh phiên từ lịch định kỳ:', error?.message));
  const runExpiry = () => autoCloseExpiredStocktakeSessions()
    .catch((error) => console.error('[stocktake] Lỗi tự động kết thúc phiên kiểm kê quá hạn:', error?.message));
  runExpiry();
  runSchedule();
  const expiryTimer = setInterval(runExpiry, 60 * 1000);
  const scheduleTimer = setInterval(runSchedule, SCHEDULE_RUN_INTERVAL_MS);
  return { expiryTimer, scheduleTimer };
}
