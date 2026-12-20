/*
 * Người thực hiện: Nguyễn Ngọc Huy-HE171157
 * Ngày thực hiện: 30-10-2026
 * Report 3 — UC-102, UC-109, UC-110. Định giá tồn kho nguyên liệu và thành phẩm.
 */
import { WmsField, WmsSelect, WmsInput, WmsButton } from '../../components/ui/WmsControls';
import { useState } from 'react';
import { useOwnerQuery } from '../../hooks/useOwnerQuery';
import { useOwnerResource } from '../../hooks/useOwnerResource';
import { ResourceState, Table, Pagination, Metric, money, quantity, datetime, labels } from './OwnerUI';
/** Chọn báo cáo nguyên liệu hoặc thành phẩm, hiển thị tổng giá trị toàn kho và bảng chi tiết. Phân trang và lọc bảng theo nhóm hoặc từ khóa. */
export default function InventoryValuationPage({ assets = false }) {
  // Chế độ tài sản cho phép chuyển giữa nguyên liệu và thành phẩm.
  const [options, setOptions] = useOwnerQuery({ type: assets ? 'skus' : 'materials', page: 1, search: '' }); const { type, ...query } = options;
  const [search, setSearch] = useState(query.search); const setQuery = (next) => setOptions({ ...next, type });
  // Lý do nghiệp vụ: Bảng chi tiết chịu bộ lọc nhóm/từ khóa, còn 4 thẻ tổng tài sản toàn kho gọi API riêng
  // (/asset-valuation/summary) để luôn giữ bối cảnh tổng tài sản cố định kể cả khi Owner đang tìm 1 mã cụ thể;
  // đồng thời tách riêng hàng cách ly (DEFECT_QUARANTINE) khỏi thành phẩm bán được theo [BR: GBR-16].
  const resource = useOwnerResource(assets ? 'asset-valuation' : 'material-valuation', { ...query, type });
  const summary = useOwnerResource('asset-valuation/summary');
  return <><header className="owner-page-heading"><div><h1>{assets ? 'Định giá tài sản kho' : 'Giá trị tồn kho nguyên liệu'}</h1></div></header>
    {/* Chỉ số toàn kho giữ phạm vi tổng hợp khi lọc bảng chi tiết. */}
    {assets && <ResourceState resource={summary}>{summary.data && <div className="owner-metrics"><Metric label="Tổng tài sản kho" value={money(summary.data.totalValue)} /><Metric label="Nguyên vật liệu" value={money(summary.data.materialValue)} /><Metric label="Thành phẩm bán được" value={money(summary.data.finishedGoodsValue)} /><Metric label="Hàng cách ly" value={money(summary.data.quarantineValue)} /></div>}</ResourceState>}
    <form className="owner-filters" onSubmit={(e) => { e.preventDefault(); setQuery({ page: 1, search: search.trim() }); }}>
      {assets && <WmsField>Nhóm hàng<WmsSelect value={type} onChange={(e) => { setOptions({ type: e.target.value, page: 1, search: '' }); setSearch(''); }}><option value="materials">Nguyên vật liệu</option><option value="skus">Thành phẩm</option></WmsSelect></WmsField>}
      <WmsField>Tìm theo mã hoặc tên<WmsInput maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)} /></WmsField><WmsButton>Tìm kiếm</WmsButton></form>
    <ResourceState resource={resource}>{resource.data && <><div className="owner-metrics"><Metric label="Giá trị nhóm hàng đang lọc" value={money(resource.data.totals.totalValue)} /><Metric label="Giá trị cách ly trong nhóm" value={money(resource.data.totals.quarantineValue)} /><Metric label="Số mã hàng" value={quantity(resource.data.total)} /></div>
      <Table paginated={false} headings={['Mã / tên', 'Đơn vị', 'Tồn vật lý bán được', 'Đã giữ chỗ', 'Cách ly', 'Đơn giá', 'Giá trị tài sản']} empty={!resource.data.items.length}>
        {resource.data.items.map((row) => <tr key={row.id}><td><strong>{row.code}</strong><small>{row.name}</small></td><td>{labels[row.unit] || row.unit}</td><td>{quantity(row.onHandQty)}</td><td>{quantity(row.reservedQty)}</td><td>{quantity(row.quarantineQty)}</td><td>{money(row.unitCost)}</td><td>{money(row.totalValue)}</td></tr>)}
      </Table><Pagination data={resource.data} onPage={(page) => setQuery({ ...query, page })} /><p className="owner-method">Thời điểm định giá: {datetime(resource.data.asOf)}</p></>}</ResourceState>
  </>;
}
