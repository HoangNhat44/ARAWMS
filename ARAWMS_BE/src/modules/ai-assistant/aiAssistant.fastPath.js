/*
 * File: aiAssistant.fastPath.js
 * Description: 0-token Fast Path for fixed statistical Quick Chips (bypasses Gemini token spend while keeping natural Vietnamese prose).
 */
import { normalizeQuestion } from './aiAssistant.cache.js';

const fmtVnd = (n) => `${Math.round(Number(n || 0)).toLocaleString('vi-VN')} đồng`;
const fmtNum = (n) => Number(n || 0).toLocaleString('vi-VN');

const CHANNEL_VI = {
  FACEBOOK_CHAT: 'Chat Facebook',
  SHOPEE: 'Shopee',
  TIKTOK: 'TikTok',
  DIRECT: 'Bán trực tiếp',
  WHOLESALE: 'Bán sỉ',
  OTHER: 'Kênh khác',
};

const QUICK_CHIP_MATCHERS = [
  {
    key: 'inventory_summary',
    match: normalizeQuestion('Tồn kho nguyên phụ liệu và thành phẩm hiện tại là bao nhiêu, giá trị ước tính thế nào?'),
    run: async (tools) => {
      const data = await tools.read_inventory_summary({ scope: 'ALL', includeLowStock: true });
      const rm = data.rawMaterials;
      const fg = data.finishedGoods;
      const totalVal = (rm?.estimatedValueVnd || 0) + (fg?.totalEstimatedValueVnd || 0);
      const lowCount = (rm?.lowStockItems?.length || 0) + (fg?.lowStockSkus?.length || 0);

      const lines = [
        `Tính đến thời điểm lấy dữ liệu, tổng giá trị tồn kho ước tính toàn xưởng đạt **${fmtVnd(totalVal)}**.`,
        `- **Kho nguyên phụ liệu**: quản lý ${fmtNum(rm?.totalItems)} danh mục, đang lưu ${fmtNum(rm?.fabricRollsInStock)} cuộn vải (${fmtNum(rm?.fabricMetersInStock)} mét), giá trị ước tính **${fmtVnd(rm?.estimatedValueVnd)}**.`,
        `- **Kho thành phẩm**: tồn thực tế ${fmtNum(fg?.onHandQty)} sản phẩm (đang giữ cho đơn ${fmtNum(fg?.reservedQty)}, **tồn khả dụng để bán ${fmtNum(fg?.availableQty)}**), giá trị hàng bán được ${fmtVnd(fg?.saleableValueVnd)} và hàng lỗi cách ly ${fmtVnd(fg?.quarantineValueVnd)}.`,
        lowCount > 0
          ? `- Hiện có **${lowCount} mặt hàng** đang chạm hoặc dưới ngưỡng an toàn, nên ưu tiên kiểm tra để lên kế hoạch nhập bổ sung sớm.`
          : '- Toàn bộ mặt hàng hiện vẫn đang trên ngưỡng tồn an toàn.',
      ];
      return { reply: lines.join('\n'), asOf: data.asOf, toolsUsed: ['read_inventory_summary'] };
    },
  },
  {
    key: 'channel_stats_30d',
    match: normalizeQuestion('30 ngày qua từng sàn (Shopee, TikTok, Chat) có bao nhiêu đơn, tỷ lệ boom hàng bao nhiêu?'),
    run: async (tools) => {
      const data = await tools.read_order_and_channel_stats({});
      const t = data.totals;
      if (!t.totalOrders) {
        return {
          reply: `Trong 30 ngày qua (${data.period.fromDate} đến ${data.period.toDate}, tạm tính đến thời điểm lấy dữ liệu), hệ thống chưa ghi nhận giao dịch đơn hàng phù hợp trong kỳ đã tra cứu.`,
          asOf: data.asOf,
          toolsUsed: ['read_order_and_channel_stats'],
        };
      }
      const channelBullets = data.byChannel.slice(0, 5).map(
        (c) => `- **${CHANNEL_VI[c.channel] || c.channel}**: ${fmtNum(c.orders)} đơn, giao thành công ${fmtNum(c.delivered)}, boom/hoàn ${fmtNum(c.boomOrReturned)} đơn (**${c.boomRatePct}%**).`
      );
      const lines = [
        `Trong 30 ngày qua (${data.period.fromDate} đến ${data.period.toDate}, tạm tính đến thời điểm lấy dữ liệu), xưởng ghi nhận **${fmtNum(t.totalOrders)} đơn hàng** với tỷ lệ boom/hoàn chung là **${t.boomRatePct}%** (${fmtNum(t.boomOrReturnedOrders)} đơn).`,
        ...channelBullets,
        `- Doanh thu dự kiến từ đơn không hủy đạt **${fmtVnd(t.grossRevenueExclCancelledVnd)}**; nên rà soát lại khâu xác nhận địa chỉ ở kênh có tỷ lệ hoàn cao nhất để giảm cước hoàn.`,
      ];
      return { reply: lines.join('\n'), asOf: data.asOf, toolsUsed: ['read_order_and_channel_stats'] };
    },
  },
  {
    key: 'customer_retention_month',
    match: normalizeQuestion('Tỷ lệ khách mới và khách quay đầu tháng này như thế nào?'),
    run: async (tools) => {
      const now = new Date();
      const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const today = now.toISOString().slice(0, 10);
      const data = await tools.read_customer_retention_stats({ fromDate: firstOfMonth, toDate: today });
      if (!data.uniqueCustomersInPeriod) {
        return {
          reply: `Tháng này (từ ${firstOfMonth} đến ${today}, tạm tính đến thời điểm lấy dữ liệu) chưa ghi nhận khách hàng phát sinh đơn hợp lệ trong kỳ đã tra cứu.`,
          asOf: data.asOf,
          toolsUsed: ['read_customer_retention_stats'],
        };
      }
      const lines = [
        `Trong tháng này (từ ${firstOfMonth} đến ${today}, tạm tính đến thời điểm lấy dữ liệu), xưởng có **${fmtNum(data.uniqueCustomersInPeriod)} khách hàng duy nhất** đặt đơn thành công.`,
        `- **Khách mới**: ${fmtNum(data.newCustomers)} khách (**${data.newCustomerRatePct}%**).`,
        `- **Khách quay đầu** (đã mua từ 2 đơn trở lên): ${fmtNum(data.returningCustomers)} khách (**${data.returningCustomerRatePct}%**).`,
        data.returningCustomerRatePct < 25
          ? '- Tỷ lệ khách quay đầu còn thấp, nên ưu tiên chăm sóc lại nhóm khách đã giao thành công bằng tin nhắn giới thiệu mẫu mới hoặc ưu đãi đơn sau.'
          : '- Tỷ lệ khách quay đầu khá ổn định, nên duy trì tốc độ giao hàng và chất lượng kiểm định để giữ tệp khách quen này.',
      ];
      return { reply: lines.join('\n'), asOf: data.asOf, toolsUsed: ['read_customer_retention_stats'] };
    },
  },
  {
    key: 'hot_and_low_stock',
    match: normalizeQuestion('Những sản phẩm nào đang bán chạy nhất và mặt hàng nào dưới ngưỡng an toàn?'),
    run: async (tools) => {
      const [perf, inv] = await Promise.all([
        tools.read_product_performance_and_seasonal_context({ limit: 5 }),
        tools.read_inventory_summary({ scope: 'ALL', includeLowStock: true }),
      ]);
      const hotText = perf.topSellingProducts.length
        ? perf.topSellingProducts
            .slice(0, 4)
            .map((p) => `${p.name} (${fmtNum(p.quantitySold)} sản phẩm / ${fmtNum(p.orderCount)} đơn)`)
            .join('; ')
        : 'chưa ghi nhận đơn đã đóng gói trong 30 ngày qua';
      const lowFg = (inv.finishedGoods?.lowStockSkus || []).slice(0, 4);
      const lowRm = (inv.rawMaterials?.lowStockItems || []).slice(0, 3);
      const lines = [
        `Trong 30 ngày gần nhất (${perf.period.fromDate} đến ${perf.period.toDate}, tạm tính đến thời điểm lấy dữ liệu), nhóm sản phẩm được đặt nhiều nhất là: **${hotText}**.`,
        lowFg.length
          ? `- **Thành phẩm chạm ngưỡng an toàn**: ${lowFg.map((s) => `${s.name} còn khả dụng ${fmtNum(s.availableQty)}`).join('; ')}.`
          : '- **Thành phẩm**: hiện chưa có mẫu nào xuống dưới ngưỡng an toàn.',
        lowRm.length
          ? `- **Nguyên phụ liệu cần lưu ý**: ${lowRm.map((m) => `${m.name} còn ${fmtNum(m.availableQty)} ${m.unit}`).join('; ')}.`
          : '- **Nguyên phụ liệu**: các mặt hàng chính vẫn đủ định mức an toàn.',
        '- Nên ưu tiên đối chiếu tỷ lệ hoàn của các mẫu bán chạy trước khi lên chuyền sản xuất thêm để tránh dồn tồn vào mẫu có lỗi form hoặc dễ hoàn.',
      ];
      return {
        reply: lines.join('\n'),
        asOf: inv.asOf,
        toolsUsed: ['read_product_performance_and_seasonal_context', 'read_inventory_summary'],
      };
    },
  },
];

export const tryFastPath = async ({ message, history = [], tools }) => {
  // Only apply 0-token fast path on fresh standalone Quick Chip queries (no follow-up history)
  if (history.length > 0) return null;
  const normalized = normalizeQuestion(message);
  const matcher = QUICK_CHIP_MATCHERS.find((item) => item.match === normalized);
  if (!matcher) return null;
  return matcher.run(tools);
};
