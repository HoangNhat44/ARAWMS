/*
 * File: staffDashboard.service.js
 * Author: Duy Anh
 * Date: 2026-11-29
 * Mô tả: UC-009 (View Dashboard) - Dashboard của Nhân viên kho: việc chờ xử lý của cả kho (xếp kệ UC-063, UC-064; xuất NPL UC-059, UC-060;
 * đóng hàng UC-091, UC-092; bàn giao UC-095), danh sách việc ưu tiên, số liệu "hôm nay của tôi" theo đúng nhân viên
 * đang đăng nhập và các mục cần chú ý. Không trả số liệu tài chính (doanh thu, COD, giá vốn).
 */
import FinishedGoodsBulkDocument from '../../../models/FinishedGoodsBulkDocument.model.js';
import MaterialTicket from '../../../models/MaterialTicket.model.js';
import PutawayAllocation from '../../../models/PutawayAllocation.model.js';
import PutawayIncident from '../../../models/PutawayIncident.model.js';
import PutawayScanEvent from '../../../models/PutawayScanEvent.model.js';
import SalesOrder from '../../../models/SalesOrder.model.js';
import { listMaterialPutawayTasks } from '../location-layout/materialPutaway.service.js';

// UC-009 - Giờ Việt Nam = UTC+7; "hôm nay" tính từ 00:00 giờ Việt Nam
const VN_OFFSET_MS = 7 * 3600000;
// UC-009 - Số việc tối đa trong danh sách việc ưu tiên
const PRIORITY_LIMIT = 8;

/** UC-009 - Thời điểm 00:00 hôm nay theo giờ Việt Nam. */
const startOfTodayVN = (now) => {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - VN_OFFSET_MS);
};
/** UC-009 - Thời điểm 00:00 thứ Hai của tuần hiện tại theo giờ Việt Nam. */
const startOfWeekVN = (now) => {
  const dayStart = startOfTodayVN(now);
  const weekday = new Date(dayStart.getTime() + VN_OFFSET_MS).getUTCDay();
  return new Date(dayStart.getTime() - ((weekday + 6) % 7) * 86400000);
};
/** UC-009 - Vị trí ngày trong tuần (0 = thứ Hai … 6 = Chủ nhật) của một thời điểm, tính từ đầu tuần. */
const weekdayIndexVN = (value, weekStart) => Math.floor((new Date(value).getTime() - weekStart.getTime()) / 86400000);
/** UC-009, UC-061, UC-064 - Số chiếc còn phải xếp của một dòng phân bổ = phân bổ − đã xếp − đã báo thiếu. */
const remainingOf = (line) =>
  Math.max(0, (line.allocatedQuantity || 0) - (line.placedQuantity || 0) - (line.shortageQuantity || 0));
/** UC-009 - Thời điểm sớm nhất trong danh sách (bỏ giá trị rỗng), dùng cho "việc cũ nhất". */
const oldest = (dates) => dates.filter(Boolean).map((date) => new Date(date)).sort((a, b) => a - b)[0] || null;
/** UC-009, UC-091 - Thời điểm đơn chuyển sang trạng thái status (lấy từ lịch sử trạng thái), không có thì dùng lúc tạo đơn. */
const enteredStatusAt = (order, statuses) =>
  (order.statusHistory || []).filter((step) => statuses.includes(step.to)).map((step) => step.at).sort()[0]
  || order.createdAt;

/**
 * UC-009, UC-059, UC-060, UC-063, UC-064, UC-091, UC-092, UC-095 - Dữ liệu dashboard của nhân viên kho.
 * Các bước xử lý:
 *  1. Việc chờ của cả kho: chiếc thành phẩm chờ xếp kệ (phân bổ đã xác nhận còn dư), cuộn / lô NPL chờ xếp,
 *     lệnh xuất NPL giao cho mình hoặc chưa giao ai, đơn đã giữ hàng chờ đóng, đơn đã đóng chờ bàn giao.
 *  2. Việc ưu tiên: gộp các việc trên, sắp theo thời gian chờ (lâu nhất trước), lấy 8 việc.
 *  3. Hôm nay của tôi (lọc theo id nhân viên đang đăng nhập, từ 00:00 giờ Việt Nam): số chiếc thành phẩm đã xếp
 *     (PutawayScanEvent.actorId), số lần xếp NPL (MaterialTicket.putawayEvents.byUserId), số đơn đã đóng
 *     (packedByStaffId) và đã bàn giao (handedOverByStaffId), kèm số liệu từng ngày của tuần hiện tại (thứ Hai → Chủ nhật).
 *  4. Cần chú ý: sự cố xếp kệ mình đã báo và còn chờ quản lý xử lý, lệnh xuất thành phẩm hàng loạt chờ lấy hàng / đang quét.
 * @param {object} user Nhân viên kho đang đăng nhập.
 * @returns {Promise<{pending, priorityTasks, myToday, attention, generatedAt}>}
 */
export async function getStaffDashboard(user, now = new Date()) {
  const dayStart = startOfTodayVN(now);
  // UC-009 - Số liệu của tôi lấy từ đầu tuần để vẽ biểu đồ theo ngày; số "hôm nay" lọc lại từ dayStart
  const weekStart = startOfWeekVN(now);
  const [allocations, materialTasks, outbounds, packingOrders, handoverCount,
    myPutawayScans, myPackedOrders, myHandedOrders, myMaterialEvents, openIncidents, finishedOutbounds] = await Promise.all([
    PutawayAllocation.find({ status: 'CONFIRMED' })
      .select('allocationCode lines confirmedAt createdAt').lean(),
    listMaterialPutawayTasks(user),
    MaterialTicket.find({ isDeleted: { $ne: true }, ticketType: { $in: ['OUTBOUND_FOR_CUTTING', 'OUTBOUND_WAREHOUSE'] },
      status: { $in: ['WAITING_PICKING', 'PICKING', 'WAITING_DISCREPANCY'] } })
      .select('ticketCode status assignedAt assignedStaffId assignedStaffName department recipient purpose createdAt lines').lean(),
    // UC-009, UC-091, UC-092 - Đơn cần đóng: đã giữ hàng / đang soạn và đã có mã vận đơn GHN (đơn chưa có vận đơn chưa đóng được)
    SalesOrder.find({ status: { $in: ['CONFIRMED_RESERVED', 'PICKING'] }, isDeleted: { $ne: true },
      'warehouseFulfillment.waybillCode': { $nin: [null, ''] } })
      .select('orderCode items.orderedQty items.quantity createdAt statusHistory').lean(),
    SalesOrder.countDocuments({ status: 'PACKED', isDeleted: { $ne: true } }),
    PutawayScanEvent.find({ actorId: user._id, createdAt: { $gte: weekStart } }).select('createdAt').lean(),
    SalesOrder.find({ 'warehouseFulfillment.packedByStaffId': user._id, 'warehouseFulfillment.packedAt': { $gte: weekStart } })
      .select('warehouseFulfillment.packedAt').lean(),
    SalesOrder.find({ 'warehouseFulfillment.handedOverByStaffId': user._id,
      'warehouseFulfillment.handedOverAt': { $gte: weekStart } }).select('warehouseFulfillment.handedOverAt').lean(),
    MaterialTicket.aggregate([
      { $match: { 'putawayEvents.byUserId': user._id, 'putawayEvents.at': { $gte: weekStart } } },
      { $unwind: '$putawayEvents' },
      { $match: { 'putawayEvents.byUserId': user._id, 'putawayEvents.at': { $gte: weekStart } } },
      { $project: { _id: 0, at: '$putawayEvents.at' } },
    ]),
    PutawayIncident.countDocuments({ reportedByUserId: user._id, status: 'OPEN' }),
    // UC-009, UC-065 - Lệnh xuất kho thành phẩm hàng loạt đang chờ lấy hàng / đang quét
    FinishedGoodsBulkDocument.find({ direction: 'OUT', status: { $in: ['WAITING_PICKING', 'PICKING'] }, isDeleted: { $ne: true } })
      .sort({ createdAt: 1 }).select('documentCode status recipient note totalQuantity items.scannedQty createdAt').lean(),
  ]);

  // UC-009 - Bước 1–2: việc chờ của cả kho và danh sách việc ưu tiên
  // UC-061, UC-064 - Thành phẩm chờ xếp kệ: số chiếc còn lại của từng kế hoạch phân bổ đã xác nhận
  const tasks = [];
  let finishedUnits = 0;
  for (const allocation of allocations) {
    const remaining = (allocation.lines || []).reduce((sum, line) => sum + remainingOf(line), 0);
    if (!remaining) continue;
    finishedUnits += remaining;
    tasks.push({ type: 'PUTAWAY', code: allocation.allocationCode, quantity: remaining, unit: 'chiếc',
      waitingSince: allocation.confirmedAt || allocation.createdAt, url: '/warehouse/putaway' });
  }
  // UC-063, UC-064 - Nguyên phụ liệu chờ xếp kệ: gom số cuộn / lô theo phiếu nhập
  const materialByReceipt = new Map();
  for (const task of materialTasks) {
    const group = materialByReceipt.get(task.receiptCode) || { count: 0 };
    group.count += 1;
    materialByReceipt.set(task.receiptCode, group);
  }
  for (const [code, group] of materialByReceipt) {
    tasks.push({ type: 'MATERIAL_PUTAWAY', code, quantity: group.count, unit: 'cuộn / lô',
      waitingSince: null, url: '/warehouse/putaway' });
  }
  // UC-059, UC-060 - Lệnh xuất NPL giao cho mình hoặc chưa giao ai, đang chờ soạn / đang soạn
  for (const ticket of outbounds) {
    tasks.push({ type: 'OUTBOUND', code: ticket.ticketCode, quantity: (ticket.lines || []).length, unit: 'dòng',
      status: ticket.status, waitingSince: ticket.assignedAt || ticket.createdAt, url: '/warehouse/staff/outbound' });
  }
  // UC-091, UC-092 - Đơn đã giữ hàng / đang soạn chờ đóng gói, tính thời gian chờ từ lúc giữ hàng
  const packingSince = [];
  for (const order of packingOrders) {
    const since = enteredStatusAt(order, ['CONFIRMED_RESERVED', 'PICKING']);
    packingSince.push(since);
    tasks.push({ type: 'PACKING', code: order.orderCode,
      quantity: (order.items || []).reduce((sum, item) => sum + (item.orderedQty ?? item.quantity ?? 0), 0),
      unit: 'món', waitingSince: since, url: '/packing/qr' });
  }
  // UC-009 - Việc chờ lâu nhất lên đầu; việc không rõ thời điểm bắt đầu chờ xếp cuối
  const priorityTasks = tasks.sort((a, b) => (a.waitingSince ? new Date(a.waitingSince).getTime() : Infinity)
    - (b.waitingSince ? new Date(b.waitingSince).getTime() : Infinity)).slice(0, PRIORITY_LIMIT);

  // UC-009, UC-064, UC-092, UC-095 - Bước 3: việc của tôi (xếp kệ, xếp NPL, đóng đơn, bàn giao), gom theo ngày trong tuần
  const byDay = Array.from({ length: 7 }, (_, index) => ({ weekday: index,
    date: new Date(weekStart.getTime() + index * 86400000), putaway: 0, materialPutaway: 0, packed: 0, handedOver: 0 }));
  /** UC-009 - Cộng 1 việc loại field vào ngày chứa thời điểm at. */
  const addToDay = (at, field) => { const day = byDay[weekdayIndexVN(at, weekStart)]; if (day) day[field] += 1; };
  /** UC-009 - Thời điểm at có thuộc hôm nay (từ 00:00 giờ Việt Nam) không. */
  const isToday = (at) => new Date(at) >= dayStart;
  myPutawayScans.forEach((scan) => addToDay(scan.createdAt, 'putaway'));
  myMaterialEvents.forEach((event) => addToDay(event.at, 'materialPutaway'));
  myPackedOrders.forEach((order) => addToDay(order.warehouseFulfillment.packedAt, 'packed'));
  myHandedOrders.forEach((order) => addToDay(order.warehouseFulfillment.handedOverAt, 'handedOver'));

  return {
    pending: {
      putaway: { finishedUnits, materialItems: materialTasks.length,
        oldestAt: oldest(tasks.filter((task) => task.type === 'PUTAWAY').map((task) => task.waitingSince)) },
      outbound: { waiting: outbounds.filter((ticket) => ticket.status === 'WAITING_PICKING').length,
        picking: outbounds.filter((ticket) => ticket.status !== 'WAITING_PICKING').length,
        oldestAt: oldest(outbounds.map((ticket) => ticket.assignedAt || ticket.createdAt)) },
      packing: { orders: packingOrders.length, oldestAt: oldest(packingSince) },
      handover: { orders: handoverCount },
    },
    priorityTasks,
    myToday: {
      putawayUnits: myPutawayScans.filter((scan) => isToday(scan.createdAt)).length,
      materialPutaways: myMaterialEvents.filter((event) => isToday(event.at)).length,
      packedOrders: myPackedOrders.filter((order) => isToday(order.warehouseFulfillment.packedAt)).length,
      handedOverOrders: myHandedOrders.filter((order) => isToday(order.warehouseFulfillment.handedOverAt)).length,
      byDay,
    },
    attention: { openIncidents,
      materialOutbound: {
        waiting: outbounds.filter((ticket) => ticket.status === 'WAITING_PICKING').length,
        picking: outbounds.filter((ticket) => ticket.status !== 'WAITING_PICKING').length,
        orders: [...outbounds]
          .sort((a, b) => new Date(a.assignedAt || a.createdAt || 0) - new Date(b.assignedAt || b.createdAt || 0))
          .slice(0, 5)
          .map((ticket) => ({
            id: String(ticket._id),
            ticketCode: ticket.ticketCode,
            status: ticket.status,
            department: ticket.department || '',
            recipient: ticket.recipient || '',
            purpose: ticket.purpose || '',
            assignedStaffName: ticket.assignedStaffName || '',
            linesCount: (ticket.lines || []).length,
            assignedAt: ticket.assignedAt || ticket.createdAt,
          })),
      },
      finishedOutbound: { waiting: finishedOutbounds.filter((doc) => doc.status === 'WAITING_PICKING').length,
        picking: finishedOutbounds.filter((doc) => doc.status === 'PICKING').length,
        // UC-009, UC-065 - Mỗi lệnh xuất là một đơn kèm ghi chú của quản lý kho; lệnh tạo sớm nhất lên đầu, tối đa 5 lệnh
        orders: finishedOutbounds.slice(0, 5).map((doc) => ({ id: String(doc._id), documentCode: doc.documentCode,
          status: doc.status, recipient: doc.recipient || '', note: doc.note || '', totalQuantity: doc.totalQuantity || 0,
          scannedQuantity: (doc.items || []).reduce((sum, line) => sum + (line.scannedQty || 0), 0), createdAt: doc.createdAt })) } },
    generatedAt: now,
  };
}
