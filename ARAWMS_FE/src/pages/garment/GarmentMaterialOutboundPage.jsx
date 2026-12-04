/*
 * File: GarmentMaterialOutboundPage.jsx
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06
 * Role: GARMENT_TECHNICIAN (Kỹ thuật viên may / KCS)
 * Description: Screen for Garment Technicians to request raw materials from Warehouse Manager for cutting.
 */
import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowUpRight,
  Plus,
  Trash2,
  RefreshCw,
  Search,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileText,
  Package,
  Layers,
  Send,
  Eye,
  X,
  UserCheck,
} from 'lucide-react';
import { garmentTechnicalService } from '../../services/garmentTechnicalService';
import { formatUnitVi, formatStatusVi, translateColorVi } from '../../utils/garmentDisplayVi';

// UC-047 - Dòng phụ liệu trống của phiếu yêu cầu xuất (phụ liệu nhập số lượng; vải chọn theo cây ở phần riêng).
const emptyLine = () => ({ rawMaterialId: '', quantity: '', note: '' });

// UC-047 - Tổng chiều dài các cây vải đã chọn của một loại vải.
const sumSelectedRolls = (material, rollIds) =>
  Math.round((material?.rolls || [])
    .filter((r) => rollIds.includes(String(r._id)))
    .reduce((sum, r) => sum + Number(r.availableLength || 0), 0) * 1000) / 1000;

// UC-050, UC-051 - Nhãn kết quả vải thừa của từng cây (theo trạng thái yêu cầu thu hồi)
const REMNANT_STATUS = {
  SCRAPPED_BELOW_THRESHOLD: { label: 'Dưới ngưỡng · chốt phế liệu', color: '#5f6368' },
  WAITING_WAREHOUSE_CONFIRMATION: { label: 'Chờ kho xác nhận & lập phiếu nhập lại', color: '#b06000' },
  PENDING_RECEIPT_TICKET: { label: 'Chờ lập phiếu nhập lại', color: '#b06000' },
  DISCREPANCY_REPORTED: { label: 'Kho báo sai lệch', color: '#c5221f' },
  WAITING_PUTAWAY_SCAN: { label: 'Đã lập phiếu nhập lại · chờ cất kệ', color: '#137333' },
  RESTOCKED: { label: 'Đã nhập lại kho', color: '#137333' },
  CANCELLED: { label: 'Đã hủy · cần ghi nhận lại', color: '#c5221f' },
  REJECTED: { label: 'Kho từ chối · cần ghi nhận lại', color: '#c5221f' },
};

// UC-048 - (A) UC-050 - Danh sách cây vải đã xuất của phiếu kèm thừa dự kiến và yêu cầu thu hồi mới nhất của từng cây
const issuedRolls = (ticket) => {
  const requests = ticket?.remnantReturns || [];
  const result = [];
  (ticket?.lines || []).forEach((line, li) => (line.sources || []).forEach((src, si) => {
    if (src.kind !== 'ROLL') return;
    const designated = (line.designatedSources || []).find((d) => d.barcode === src.barcode);
    const own = requests.filter((r) => r.sourceBarcode === src.barcode);
    result.push({
      key: `${li}-${si}`,
      barcode: src.barcode,
      issued: src.quantity,
      expectedRemnant: designated?.expectedRemnantQty ?? null,
      latest: own[own.length - 1] || null,
    });
  }));
  return result;
};

// UC-051 - Mã các phiếu nhập lại vải thừa (PNTH) đã sinh từ phiếu xuất
const receiptCodes = (ticket) => [...new Set((ticket?.remnantReturns || [])
  .map((r) => r.generatedInboundTicketId?.ticketCode).filter(Boolean))];

export default function GarmentMaterialOutboundPage() {
  const [tickets, setTickets] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [threshold, setThreshold] = useState(2.0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Search & Filter
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Modal create
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [purpose, setPurpose] = useState('');
  const [department, setDepartment] = useState('XƯỞNG MAY');
  const [lines, setLines] = useState([]);
  // UC-047 - Cây vải đã chọn theo từng loại vải: { [rawMaterialId]: [rollId, ...] }
  const [rollSelection, setRollSelection] = useState({});
  const [fabricSearch, setFabricSearch] = useState('');
  // UC-047 - Số lượng xuất dự kiến (dùng để cắt) của từng cây vải đã chọn: { [rollId]: '12.5' }
  const [expectedQty, setExpectedQty] = useState({});
  // UC-047 - Số lượng cần xuất theo từng loại vải, dùng để tự chọn cây theo FIFO: { [rawMaterialId]: '15' }
  const [needQty, setNeedQty] = useState({});

  // Modal detail
  const [viewingTicket, setViewingTicket] = useState(null);

  // UC-047, UC-048 - Tải danh mục NPL (kèm cây vải) và danh sách phiếu xuất.
  // silent = true: làm mới nền (realtime / 8 giây) không bật trạng thái loading, không xóa thông báo lỗi,
  // và chỉ cập nhật state khi dữ liệu thực sự thay đổi để không render lại trang khi người dùng đang cuộn.
  const lastPayloadRef = useRef({ materials: '', tickets: '' });
  const loadData = async (silent = false) => {
    try {
      if (!silent) {
        setLoading(true);
        setError('');
      }
      const [optRes, ticketsRes] = await Promise.all([
        garmentTechnicalService.remnant.getOptions(),
        garmentTechnicalService.remnant.getOutboundRequests(),
      ]);

      const optData = optRes.data?.data || optRes.data || {};
      const nextMaterials = optData.materials || [];
      const materialsKey = JSON.stringify(nextMaterials);
      if (materialsKey !== lastPayloadRef.current.materials) {
        lastPayloadRef.current.materials = materialsKey;
        setMaterials(nextMaterials);
        // UC-047 - Bỏ các cây vải đã chọn nhưng không còn khả dụng (vừa bị phiếu khác giữ / đã xuất)
        const rollIdsByMat = new Map(nextMaterials.map((m) => [String(m._id), new Set((m.rolls || []).map((r) => String(r._id)))]));
        setRollSelection((prev) => {
          let changed = false;
          const next = {};
          Object.entries(prev).forEach(([matId, ids]) => {
            const available = rollIdsByMat.get(matId);
            const kept = available ? ids.filter((x) => available.has(x)) : [];
            if (kept.length !== ids.length) changed = true;
            if (kept.length) next[matId] = kept;
          });
          return changed ? next : prev;
        });
      }
      if (optData.threshold != null) {
        setThreshold(Number(optData.threshold));
      }

      const ticketsData = ticketsRes.data?.data || ticketsRes.data || [];
      const ticketsKey = JSON.stringify(ticketsData);
      if (ticketsKey !== lastPayloadRef.current.tickets) {
        lastPayloadRef.current.tickets = ticketsKey;
        setTickets(ticketsData);
      }
    } catch (err) {
      if (!silent) setError(err.response?.data?.message || err.message || 'Không thể tải dữ liệu yêu cầu xuất kho');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleRealtime = () => {
      loadData(true);
    };
    window.addEventListener('arawms-material-outbound-realtime', handleRealtime);
    const interval = setInterval(() => {
      loadData(true);
    }, 8000); // 8s auto-refresh fallback
    return () => {
      window.removeEventListener('arawms-material-outbound-realtime', handleRealtime);
      clearInterval(interval);
    };
  }, []);

  // UC-047 - Thêm một dòng phụ liệu vào phiếu yêu cầu
  const handleAddLine = () => {
    setLines([...lines, emptyLine()]);
  };

  // UC-047 - Xóa một dòng phụ liệu
  const handleRemoveLine = (index) => {
    setLines(lines.filter((_, i) => i !== index));
  };

  // UC-047 - Cập nhật một trường của dòng phụ liệu; đổi phụ liệu thì xóa số lượng đã nhập
  const handleLineChange = (index, field, value) => {
    setLines((prev) => prev.map((line, i) => {
      if (i !== index) return line;
      if (field === 'rawMaterialId') return { ...line, rawMaterialId: value, quantity: '' };
      return { ...line, [field]: value };
    }));
  };

  // UC-047 - Chọn / bỏ chọn một cây vải cụ thể (được chọn nhiều cây, nhiều loại vải trong một phiếu)
  const handleToggleRoll = (materialId, rollId) => {
    setRollSelection((prev) => {
      const current = prev[materialId] || [];
      const ids = current.includes(rollId) ? current.filter((x) => x !== rollId) : [...current, rollId];
      return { ...prev, [materialId]: ids };
    });
  };

  // UC-047 - Chọn tất cả / bỏ chọn tất cả cây vải của một loại vải
  const handleToggleAllRolls = (material) => {
    const materialId = String(material._id);
    setRollSelection((prev) => {
      const allIds = (material.rolls || []).map((r) => String(r._id));
      const current = prev[materialId] || [];
      const allSelected = allIds.length > 0 && allIds.every((x) => current.includes(x));
      return { ...prev, [materialId]: allSelected ? [] : allIds };
    });
  };

  // UC-047 - Gợi ý FIFO theo số lượng cần xuất của một loại vải: lấy lần lượt từ cây nhập kho sớm nhất,
  // cây nào dùng hết thì dự kiến = chiều dài cây, cây cuối chỉ dự kiến phần còn thiếu (ví dụ cần 15 m:
  // cây cũ nhất 10 m dự kiến 10 m, cây cũ nhì 10 m dự kiến 5 m). Kỹ thuật viên vẫn sửa tay được sau đó.
  const handleNeedQtyChange = (material, value) => {
    const materialId = String(material._id);
    setNeedQty((prev) => ({ ...prev, [materialId]: value }));
    const need = Number(value);
    const rolls = material.rolls || [];
    const oldIds = rollSelection[materialId] || [];
    if (value === '' || !Number.isFinite(need) || need <= 0) {
      setRollSelection((prev) => ({ ...prev, [materialId]: [] }));
      setExpectedQty((prev) => { const next = { ...prev }; oldIds.forEach((x) => delete next[x]); return next; });
      return;
    }
    const fifo = [...rolls].sort((a, b) => new Date(a.fifoInboundTimestamp || 0) - new Date(b.fifoInboundTimestamp || 0));
    let remaining = Math.round(need * 1000) / 1000;
    const ids = [];
    const estimates = {};
    for (const roll of fifo) {
      if (remaining <= 0) break;
      const use = Math.round(Math.min(remaining, Number(roll.availableLength)) * 1000) / 1000;
      if (use <= 0) continue;
      ids.push(String(roll._id));
      estimates[String(roll._id)] = String(use);
      remaining = Math.round((remaining - use) * 1000) / 1000;
    }
    setRollSelection((prev) => ({ ...prev, [materialId]: ids }));
    setExpectedQty((prev) => {
      const next = { ...prev };
      oldIds.forEach((x) => delete next[x]);
      return { ...next, ...estimates };
    });
  };

  // UC-047 - Đóng form tạo yêu cầu và xóa các lựa chọn đang nhập
  const resetCreateForm = () => {
    setShowCreateModal(false);
    setPurpose('');
    setLines([]);
    setRollSelection({});
    setFabricSearch('');
    setExpectedQty({});
    setNeedQty({});
  };

  // UC-047 - Gửi phiếu yêu cầu xuất NPL tới Quản lý kho: mỗi loại vải có cây được chọn thành một dòng,
  // kèm các dòng phụ liệu có số lượng > 0
  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!purpose.trim()) {
      setError('Vui lòng nhập mục đích xuất nguyên phụ liệu');
      return;
    }

    // Dòng vải: lấy từ các cây đã tích chọn; mỗi cây kèm số lượng xuất dự kiến (> 0 và không vượt chiều dài cây)
    const fabricLines = Object.entries(rollSelection)
      .filter(([, ids]) => ids.length > 0)
      .map(([rawMaterialId, rollIds]) => ({
        rawMaterialId,
        rolls: rollIds.map((rollId) => ({ rollId, expectedQuantity: Number(expectedQty[rollId]) })),
        note: '',
      }));
    for (const fl of fabricLines) {
      const mat = materials.find((m) => String(m._id) === fl.rawMaterialId);
      for (const r of fl.rolls) {
        const roll = (mat?.rolls || []).find((x) => String(x._id) === r.rollId);
        if (!(r.expectedQuantity > 0) || r.expectedQuantity > Number(roll?.availableLength || 0) + 0.0001) {
          setError(`Cây vải ${roll?.rollBarcode || ''}: số lượng xuất dự kiến phải lớn hơn 0 và không vượt ${roll?.availableLength || 0} ${formatUnitVi(mat?.unit)} còn lại của cây.`);
          return;
        }
      }
    }

    // Dòng phụ liệu: kiểm tra không trùng và có số lượng hợp lệ
    const chosenIds = lines.filter((l) => l.rawMaterialId).map((l) => String(l.rawMaterialId));
    if (new Set(chosenIds).size !== chosenIds.length) {
      setError('Mỗi phụ liệu chỉ chọn trên một dòng.');
      return;
    }
    const auxiliaryLines = lines
      .filter((l) => l.rawMaterialId && Number(l.quantity) > 0)
      .map((l) => ({ rawMaterialId: l.rawMaterialId, quantity: Number(l.quantity), note: l.note || '' }));

    if (fabricLines.length + auxiliaryLines.length === 0) {
      setError('Vui lòng tích chọn ít nhất một cây vải hoặc nhập phụ liệu với số lượng > 0');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const payload = {
        purpose: purpose.trim(),
        department: department.trim() || 'XƯỞNG MAY',
        lines: [...fabricLines, ...auxiliaryLines],
      };

      const res = await garmentTechnicalService.remnant.createOutboundRequest(payload);
      const created = res.data?.data || res.data;
      const rollCount = fabricLines.reduce((sum, l) => sum + l.rollIds.length, 0);
      setNotice(`✓ Đã tạo Phiếu yêu cầu xuất "${created.ticketCode}"${rollCount ? ` (${rollCount} cây vải)` : ''} gửi Quản lý kho!`);
      resetCreateForm();
      loadData();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Không thể tạo yêu cầu xuất nguyên liệu');
      // Cây vải có thể vừa bị phiếu khác giữ: tải lại danh sách cây để kỹ thuật viên chọn lại
      if (err.response?.data?.error?.code === 'ROLL_NOT_AVAILABLE' || err.response?.status === 409) loadData();
    } finally {
      setBusy(false);
    }
  };

  // UC-047 - Nhóm nguyên phụ liệu cho form: vải (chọn theo cây, lọc theo ô tìm kiếm) và phụ liệu (nhập số lượng)
  const fabricMaterials = materials
    .filter((m) => m.materialType === 'FABRIC')
    .filter((m) => {
      const q = fabricSearch.trim().toLowerCase();
      return !q || `${m.materialCode} ${m.materialName} ${translateColorVi(m.color) || ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.rolls?.length || 0) - (a.rolls?.length || 0));
  const auxiliaryMaterials = materials.filter((m) => m.materialType !== 'FABRIC');
  const selectedRollCount = Object.values(rollSelection).reduce((sum, ids) => sum + ids.length, 0);

  // Filtered tickets
  const filteredTickets = tickets.filter((t) => {
    const matchStatus =
      statusFilter === 'ALL' ||
      t.status === statusFilter ||
      (statusFilter === 'WAITING_SCAN' && t.status === 'DRAFT');
    const matchSearch =
      !searchTerm ||
      (t.ticketCode && t.ticketCode.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (t.purpose && t.purpose.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (t.recipient && t.recipient.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (t.assignedStaffName && t.assignedStaffName.toLowerCase().includes(searchTerm.toLowerCase()));
    return matchStatus && matchSearch;
  });

  return (
    <div className="ara-page" style={{ padding: '1.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Toast Messages */}
      {notice && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          background: '#006c4a',
          color: '#FFFFFF',
          padding: '12px 18px',
          borderRadius: '8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          zIndex: 9999,
          fontSize: '0.9rem',
          fontWeight: 600,
        }}>
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} style={{ background: 'none', border: 'none', color: '#FFF', fontSize: '18px', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {error && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          background: '#a31d1d',
          color: '#FFFFFF',
          padding: '12px 18px',
          borderRadius: '8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          zIndex: 9999,
          fontSize: '0.9rem',
          fontWeight: 600,
        }}>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} style={{ background: 'none', border: 'none', color: '#FFF', fontSize: '18px', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--ara-gold)', fontSize: '0.85rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            <ArrowUpRight size={18} /> Phân hệ Kỹ thuật may · Xuất nguyên phụ liệu
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--ara-noir)', margin: '0.25rem 0' }}>
            Yêu cầu xuất nguyên phụ liệu cắt may
          </h1>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            type="button"
            onClick={() => loadData()}
            className="btn-ara-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.1rem' }}
            disabled={loading}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="btn-ara-primary"
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.25rem' }}
          >
            <Plus size={18} />
            <span>Tạo yêu cầu xuất nguyên phụ liệu mới</span>
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div style={{
        background: 'var(--ara-bg-surface)',
        border: '1px solid var(--ara-border)',
        borderRadius: 'var(--radius-md)',
        padding: '1rem',
        marginBottom: '1.5rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '1rem',
      }}>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {[
            ['ALL', 'Tất cả phiếu'],
            ['WAITING_SCAN', 'Chờ duyệt'],
            ['WAITING_PICKING', 'Chờ lấy hàng'],
            ['PICKING', 'Đang xuất kho'],
            ['WAITING_REMNANT_RETURN', 'Chờ nhập lại vải thừa'],
            ['COMPLETED', 'Hoàn thành'],
            ['CANCELLED', 'Đã hủy'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              style={{
                padding: '0.45rem 0.85rem',
                borderRadius: 'var(--radius-sm)',
                fontSize: '0.85rem',
                fontWeight: 600,
                border: '1px solid',
                borderColor: statusFilter === val ? 'var(--ara-gold)' : 'var(--ara-border)',
                background: statusFilter === val ? 'var(--ara-gold)' : '#FFFFFF',
                color: statusFilter === val ? '#FFFFFF' : 'var(--ara-text)',
                cursor: 'pointer',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#FFFFFF', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', padding: '0.4rem 0.8rem', minWidth: '280px' }}>
          <Search size={16} color="var(--ara-text-muted)" />
          <input
            type="text"
            placeholder="Tìm theo mã phiếu, mục đích, người nhận..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ border: 'none', outline: 'none', width: '100%', fontSize: '0.88rem' }}
          />
        </div>
      </div>

      {/* Outbound Tickets Table */}
      <div style={{ background: '#FFFFFF', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              <th style={{ padding: '0.85rem 1rem' }}>Mã phiếu xuất</th>
              <th style={{ padding: '0.85rem 1rem' }}>Mục đích & Bộ phận</th>
              <th style={{ padding: '0.85rem 1rem' }}>Nguyên phụ liệu yêu cầu</th>
              <th style={{ padding: '0.85rem 1rem' }}>Người tạo & Ngày tạo</th>
              <th style={{ padding: '0.85rem 1rem' }}>Trạng thái kho</th>
              <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {filteredTickets.length > 0 ? (
              filteredTickets.map((t) => {
                const isCompleted = t.status === 'COMPLETED';
                const isWaiting = t.status === 'WAITING_SCAN' || t.status === 'DRAFT';
                const isCancelled = t.status === 'CANCELLED';

                const totalItems = (t.lines || []).reduce((sum, l) => sum + (l.quantity || 0), 0);
                const hasSources = (t.lines || []).some((l) => (l.sources || []).length > 0);

                return (
                  <tr key={t._id} style={{ borderBottom: '1px solid var(--ara-border)' }}>
                    <td style={{ padding: '1rem' }}>
                      <strong style={{ color: 'var(--ara-noir)', fontSize: '0.95rem' }}>{t.ticketCode}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                        Loại: {t.ticketType === 'OUTBOUND_FOR_CUTTING' ? 'Xuất cắt may' : 'Xuất kho nguyên phụ liệu'}
                      </div>
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <div style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>{t.purpose || 'Cắt may sản xuất'}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                        Bộ phận: {t.department || 'XƯỞNG MAY'} · Người nhận: {t.recipient || '—'}
                      </div>
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <div>
                        <strong>{t.lines?.length || 0} loại</strong> ({totalItems} mét/chiếc)
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                        {t.lines?.slice(0, 2).map((l) => `${l.materialName || l.materialCode} (${l.quantity} ${formatUnitVi(l.unit)})`).join(', ')}
                        {t.lines?.length > 2 && ' ...'}
                      </div>
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t.createdByUserId?.fullName || 'Kỹ thuật viên may'}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                        {t.issueDate || t.createdAt ? new Date(t.issueDate || t.createdAt).toLocaleDateString('vi-VN') : '—'}
                      </div>
                    </td>
                    <td style={{ padding: '1rem' }}>
                      {t.status === 'WAITING_SCAN' || t.status === 'DRAFT' ? (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '0.28rem 0.75rem',
                          borderRadius: 999,
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          background: '#fff0da',
                          color: '#b06000',
                        }}>
                          <Clock size={13} /> Chờ quản lý kho duyệt
                        </span>
                      ) : t.status === 'WAITING_PICKING' ? (
                        <div>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '0.28rem 0.75rem',
                            borderRadius: 999,
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            background: '#e8f0fe',
                            color: '#1a73e8',
                          }}>
                            <UserCheck size={13} /> Chờ lấy hàng
                          </span>
                          {t.assignedStaffName && (
                            <div style={{ fontSize: '0.75rem', color: '#1a73e8', marginTop: 3 }}>
                              Nhân viên: <strong>{t.assignedStaffName}</strong>
                            </div>
                          )}
                        </div>
                      ) : t.status === 'PICKING' ? (
                        <div>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '0.28rem 0.75rem',
                            borderRadius: 999,
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            background: '#e3f2fd',
                            color: '#0d47a1',
                            border: '1px solid #90caf9',
                          }}>
                            <RefreshCw size={12} className="spin" /> Đang xuất kho
                          </span>
                          {t.assignedStaffName && (
                            <div style={{ fontSize: '0.75rem', color: '#0d47a1', marginTop: 3 }}>
                              Nhân viên: <strong>{t.assignedStaffName}</strong>
                            </div>
                          )}
                        </div>
                      ) : t.status === 'WAITING_DISCREPANCY' ? (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '0.28rem 0.75rem',
                          borderRadius: 999,
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          background: '#fce8e6',
                          color: '#c5221f',
                        }}>
                          <AlertCircle size={13} /> Chờ xử lý sai lệch
                        </span>
                      ) : t.status === 'WAITING_REMNANT_RETURN' ? (
                        /* UC-050, UC-051 - Đã bàn giao nguyên cây, chờ chốt vải thừa từng cây */
                        <div>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '0.28rem 0.75rem',
                            borderRadius: 999,
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            background: '#fff0da',
                            color: '#8a4b00',
                          }}>
                            <Layers size={13} /> Chờ nhập lại vải thừa
                          </span>
                          <div style={{ fontSize: '0.75rem', color: '#8a4b00', marginTop: 3 }}>
                            Đã chốt {issuedRolls(t).filter((r) => r.latest && ['SCRAPPED_BELOW_THRESHOLD', 'WAITING_PUTAWAY_SCAN', 'RESTOCKED'].includes(r.latest.status)).length}/{issuedRolls(t).length} cây
                          </div>
                        </div>
                      ) : t.status === 'COMPLETED' ? (
                        <div>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '0.28rem 0.75rem',
                            borderRadius: 999,
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            background: '#e6f4ea',
                            color: '#137333',
                          }}>
                            <CheckCircle2 size={13} /> Hoàn thành
                          </span>
                          <div style={{ fontSize: '0.75rem', color: '#137333', marginTop: 3 }}>
                            {receiptCodes(t).length ? `✓ Kết thúc bằng phiếu nhập lại ${receiptCodes(t).join(', ')}` : '✓ Đã xuất kho nguyên phụ liệu'}
                          </div>
                        </div>
                      ) : (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '0.28rem 0.75rem',
                          borderRadius: 999,
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          background: '#f1f3f4',
                          color: '#5f6368',
                        }}>
                          <X size={13} /> Đã hủy
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '1rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => setViewingTicket(t)}
                        className="btn-ara-secondary"
                        style={{ padding: '0.4rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <Eye size={14} /> Chi tiết
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="6" style={{ padding: '3rem', textAlign: 'center', color: 'var(--ara-text-muted)' }}>
                  <Package size={36} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                  <div>Chưa có yêu cầu xuất nguyên phụ liệu nào.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* CREATE MODAL */}
      {showCreateModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          overscrollBehavior: 'contain',
          display: 'grid',
          placeItems: 'center',
          padding: '1rem',
          zIndex: 10000,
        }}>
          <form
            onSubmit={handleCreateSubmit}
            style={{
              background: '#FFFFFF',
              borderRadius: 'var(--radius-md)',
              width: '850px',
              maxWidth: '96vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 24px 60px rgba(0,0,0,0.2)',
              overflow: 'hidden',
            }}
          >
            {/* Modal Head */}
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--ara-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ara-gold)', textTransform: 'uppercase' }}>KỸ THUẬT MAY</span>
                <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.25rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                  Lập phiếu yêu cầu xuất nguyên phụ liệu
                </h3>
              </div>
              <button type="button" onClick={() => setShowCreateModal(false)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--ara-text-muted)' }}>
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Bộ phận yêu cầu *
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="Ví dụ: Xưởng may chuyền 1"
                    style={{ width: '100%', padding: '0.6rem 0.8rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.9rem' }}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Mục đích sử dụng (Lệnh sản xuất / Đơn hàng) *
                  </label>
                  <input
                    type="text"
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Ví dụ: Cắt may áo khoác thu đông theo Lệnh sản xuất #45"
                    style={{ width: '100%', padding: '0.6rem 0.8rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.9rem' }}
                    required
                  />
                </div>
              </div>

              {/* UC-047 - Phần 1: Chọn từng cây vải cần xuất (mỗi loại vải hiện sẵn danh sách cây, chọn được nhiều cây) */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', gap: '1rem', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                    <Layers size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                    Chọn cây vải cần xuất
                    <span style={{ marginLeft: 8, fontSize: '0.8rem', fontWeight: 600, color: 'var(--ara-gold)' }}>
                      Đã chọn {selectedRollCount} cây
                    </span>
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', padding: '0.3rem 0.6rem', minWidth: '240px' }}>
                    <Search size={14} color="var(--ara-text-muted)" />
                    <input
                      type="text"
                      placeholder="Tìm loại vải theo mã, tên, màu..."
                      value={fabricSearch}
                      onChange={(e) => setFabricSearch(e.target.value)}
                      style={{ border: 'none', outline: 'none', width: '100%', fontSize: '0.82rem' }}
                    />
                  </div>
                </div>

                {fabricMaterials.length === 0 ? (
                  <div style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)', fontStyle: 'italic', padding: '0.75rem', border: '1px dashed var(--ara-border)', borderRadius: 'var(--radius-sm)' }}>
                    Không có loại vải nào phù hợp.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {fabricMaterials.map((mat) => {
                      const matId = String(mat._id);
                      const selectedIds = rollSelection[matId] || [];
                      const rolls = mat.rolls || [];
                      const total = sumSelectedRolls(mat, selectedIds);
                      // UC-047 - Ước tính của một cây: dự kiến xuất đã nhập, vượt chiều dài hay không, vải thừa dự kiến = chiều dài cây - dự kiến
                      const rollEstimate = (roll) => {
                        const rawVal = expectedQty[String(roll._id)];
                        const expected = Number(rawVal);
                        const valid = rawVal !== undefined && rawVal !== '' && Number.isFinite(expected) && expected > 0;
                        const over = valid && expected > Number(roll.availableLength) + 0.0001;
                        return { expected, over, remnant: valid && !over ? Math.round((Number(roll.availableLength) - expected) * 1000) / 1000 : null };
                      };
                      return (
                        <div key={matId} style={{ border: `1px solid ${selectedIds.length ? 'var(--ara-gold)' : 'var(--ara-border)'}`, borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                          {/* Tiêu đề loại vải: mã, tên, màu, số cây khả dụng và tổng đã chọn */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', padding: '0.55rem 0.75rem', background: 'var(--ara-bg-surface)', borderBottom: rolls.length ? '1px solid var(--ara-border)' : 'none' }}>
                            <div>
                              <div style={{ fontWeight: 700, color: 'var(--ara-noir)', fontSize: '0.88rem' }}>
                                {mat.materialName}{mat.color ? ` · ${translateColorVi(mat.color)}` : ''}
                              </div>
                              <div style={{ fontSize: '0.74rem', color: 'var(--ara-text-muted)', fontFamily: 'monospace' }}>
                                {mat.materialCode} · {rolls.length} cây khả dụng · {mat.availableRollLength || 0} {formatUnitVi(mat.unit)}
                                {mat.widthCm ? ` · Khổ ${mat.widthCm} cm` : ''}
                              </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                              {selectedIds.length > 0 && (
                                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--ara-gold)', whiteSpace: 'nowrap' }}>
                                  {selectedIds.length} cây · {total} {formatUnitVi(mat.unit)}
                                </span>
                              )}
                              {rolls.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleAllRolls(mat)}
                                  style={{ background: 'none', border: 'none', color: 'var(--ara-gold)', fontWeight: 600, cursor: 'pointer', fontSize: '0.8rem', whiteSpace: 'nowrap' }}
                                >
                                  {selectedIds.length === rolls.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                                </button>
                              )}
                            </div>
                          </div>

                          {/* UC-047 - Nhập số lượng cần xuất: hệ thống tự chọn cây theo FIFO (cũ nhất trước) và chia số dự kiến cho từng cây */}
                          {rolls.length > 0 && (() => {
                            const rawNeed = needQty[matId] ?? '';
                            const need = Number(rawNeed);
                            const short = rawNeed !== '' && Number.isFinite(need) && need > Number(mat.availableRollLength || 0) + 0.0001;
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', padding: '0.6rem 0.75rem', borderBottom: '1px solid var(--ara-border)', fontSize: '0.82rem' }}>
                                <label style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>Số lượng cần xuất</label>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                  <input
                                    type="number"
                                    min="0.1"
                                    step="0.1"
                                    placeholder="VD: 15"
                                    value={rawNeed}
                                    onChange={(e) => handleNeedQtyChange(mat, e.target.value)}
                                    style={{ width: '120px', padding: '0.4rem 0.6rem', border: `1px solid ${short ? '#c5221f' : 'var(--ara-border)'}`, borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}
                                  />
                                  <span style={{ color: 'var(--ara-text-muted)' }}>{formatUnitVi(mat.unit)}</span>
                                </div>
                                <span style={{ color: short ? '#c5221f' : 'var(--ara-text-muted)', fontSize: '0.76rem' }}>
                                  {short
                                    ? `Chỉ còn ${mat.availableRollLength} ${formatUnitVi(mat.unit)} khả dụng: đã chọn hết các cây`
                                    : 'Tự chọn cây theo FIFO (nhập kho sớm nhất trước); có thể sửa tay bên dưới'}
                                </span>
                              </div>
                            );
                          })()}

                          {/* UC-047 - Tổng hợp các cây đã chọn: tổng chiều dài, tổng xuất dự kiến và tổng vải thừa dự kiến (cộng theo từng cây) */}
                          {selectedIds.length > 0 && (() => {
                            const selectedRolls = rolls.filter((r) => selectedIds.includes(String(r._id)));
                            const filled = selectedRolls.filter((r) => rollEstimate(r).remnant != null);
                            const sumExpected = Math.round(filled.reduce((s, r) => s + rollEstimate(r).expected, 0) * 1000) / 1000;
                            const sumRemnant = Math.round(filled.reduce((s, r) => s + rollEstimate(r).remnant, 0) * 1000) / 1000;
                            const missing = selectedRolls.length - filled.length;
                            return (
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', padding: '0.6rem 0.75rem', background: '#fffaf0', borderBottom: '1px solid var(--ara-border)', fontSize: '0.8rem' }}>
                                <div>
                                  <div style={{ color: 'var(--ara-text-muted)' }}>Tổng chiều dài cây đã chọn</div>
                                  <strong style={{ fontSize: '0.95rem' }}>{total} {formatUnitVi(mat.unit)}</strong>
                                </div>
                                <div>
                                  <div style={{ color: 'var(--ara-text-muted)' }}>Tổng xuất dự kiến</div>
                                  <strong style={{ fontSize: '0.95rem' }}>{sumExpected} {formatUnitVi(mat.unit)}</strong>
                                  {missing > 0 && <div style={{ color: '#c5221f' }}>Còn {missing} cây chưa nhập dự kiến</div>}
                                </div>
                                <div>
                                  <div style={{ color: 'var(--ara-text-muted)' }}>Tổng vải thừa dự kiến</div>
                                  <strong style={{ fontSize: '0.95rem', color: '#137333' }}>{sumRemnant} {formatUnitVi(mat.unit)}</strong>
                                </div>
                              </div>
                            );
                          })()}

                          {/* UC-047 - Danh sách từng cây vải (mới nhất đến cũ nhất): tích chọn cây, nhập số lượng xuất dự kiến của cây, tự tính vải thừa dự kiến = chiều dài cây - dự kiến */}
                          {rolls.length === 0 ? null : (
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                              <thead>
                                <tr style={{ color: 'var(--ara-text-muted)', fontSize: '0.7rem', textTransform: 'uppercase' }}>
                                  <th style={{ padding: '0.4rem 0.65rem', width: '32px' }}></th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'left' }}>Mã cây vải</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'left' }}>Lô NCC</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'left' }}>Vị trí kệ</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'right' }}>Chiều dài còn</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'left', width: '140px' }}>Xuất dự kiến</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'right' }}>Thừa dự kiến</th>
                                  <th style={{ padding: '0.4rem 0.65rem', textAlign: 'left' }}>Ngày nhập</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rolls.map((roll) => {
                                  const rollId = String(roll._id);
                                  const checked = selectedIds.includes(rollId);
                                  const est = rollEstimate(roll);
                                  return (
                                    <tr
                                      key={rollId}
                                      onClick={() => handleToggleRoll(matId, rollId)}
                                      style={{ cursor: 'pointer', background: checked ? '#fff4e0' : 'transparent', borderTop: '1px solid #f0e6d8' }}
                                    >
                                      <td style={{ padding: '0.4rem 0.65rem' }}>
                                        <input type="checkbox" checked={checked} readOnly style={{ pointerEvents: 'none' }} />
                                      </td>
                                      <td style={{ padding: '0.4rem 0.65rem', fontFamily: 'monospace', fontWeight: 700 }}>
                                        {roll.rollBarcode}
                                        {roll.isRemnantRoll && (
                                          <span style={{ marginLeft: 6, fontFamily: 'inherit', fontSize: '0.68rem', fontWeight: 600, background: '#e8f0fe', color: '#1a73e8', padding: '1px 6px', borderRadius: 999 }}>
                                            Vải thừa nhập lại
                                          </span>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.65rem' }}>{roll.supplierLotCode || '—'}</td>
                                      <td style={{ padding: '0.4rem 0.65rem' }}>{roll.locationCode || '—'}{roll.rackName ? ` · ${roll.rackName}` : ''}</td>
                                      <td style={{ padding: '0.4rem 0.65rem', textAlign: 'right', fontWeight: 700 }}>
                                        {roll.availableLength} {formatUnitVi(mat.unit)}
                                      </td>
                                      {/* Ô nhập dự kiến chỉ mở khi cây được chọn; bấm vào ô không làm bỏ chọn cây */}
                                      <td style={{ padding: '0.3rem 0.65rem' }} onClick={(e) => checked && e.stopPropagation()}>
                                        {checked ? (
                                          <div>
                                            <input
                                              type="number"
                                              min="0.1"
                                              step="0.1"
                                              max={roll.availableLength}
                                              placeholder={`≤ ${roll.availableLength}`}
                                              value={expectedQty[rollId] ?? ''}
                                              onChange={(e) => setExpectedQty((prev) => ({ ...prev, [rollId]: e.target.value }))}
                                              style={{ width: '100%', padding: '0.3rem 0.45rem', border: `1px solid ${est.over ? '#c5221f' : 'var(--ara-border)'}`, borderRadius: 'var(--radius-sm)', fontSize: '0.8rem' }}
                                            />
                                            {est.over && <div style={{ color: '#c5221f', fontSize: '0.7rem' }}>Vượt chiều dài cây</div>}
                                          </div>
                                        ) : (
                                          <span style={{ color: 'var(--ara-text-muted)' }}>—</span>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.65rem', textAlign: 'right' }}>
                                        {checked && est.remnant != null ? (
                                          <div>
                                            <strong style={{ color: '#137333' }}>{est.remnant} {formatUnitVi(mat.unit)}</strong>
                                            {est.remnant > 0 && (
                                              <div style={{ fontSize: '0.68rem', color: est.remnant >= threshold ? '#b06000' : 'var(--ara-text-muted)' }}>
                                                {est.remnant >= threshold ? `≥ ngưỡng ${threshold} m: nhập lại kho` : `< ngưỡng ${threshold} m`}
                                              </div>
                                            )}
                                          </div>
                                        ) : (
                                          <span style={{ color: 'var(--ara-text-muted)' }}>—</span>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.4rem 0.65rem' }}>
                                        {roll.fifoInboundTimestamp ? new Date(roll.fifoInboundTimestamp).toLocaleDateString('vi-VN') : '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* UC-047 - Phần 2: Phụ liệu (cúc, khóa kéo, chỉ...) nhập số lượng, kho phân bổ lô khi duyệt */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                    <Package size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                    Phụ liệu cần xuất
                  </label>
                  <button
                    type="button"
                    onClick={handleAddLine}
                    className="btn-ara-secondary"
                    disabled={auxiliaryMaterials.length === 0}
                    style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                  >
                    <Plus size={14} /> Thêm phụ liệu
                  </button>
                </div>

                {lines.length === 0 ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', fontStyle: 'italic' }}>
                    {auxiliaryMaterials.length === 0 ? 'Chưa có phụ liệu nào trong danh mục.' : 'Chưa chọn phụ liệu nào.'}
                  </div>
                ) : (
                  <div style={{ border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                          <th style={{ padding: '0.6rem 0.75rem', width: '45%' }}>Phụ liệu</th>
                          <th style={{ padding: '0.6rem 0.75rem', width: '25%' }}>Số lượng yêu cầu</th>
                          <th style={{ padding: '0.6rem 0.75rem', width: '25%' }}>Ghi chú</th>
                          <th style={{ padding: '0.6rem 0.75rem', width: '5%', textAlign: 'center' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((line, idx) => {
                          const selectedMat = auxiliaryMaterials.find((m) => String(m._id) === String(line.rawMaterialId));
                          const usedElsewhere = new Set(lines.filter((_, i) => i !== idx).map((l) => String(l.rawMaterialId)));
                          return (
                            <tr key={idx} style={{ borderBottom: '1px solid var(--ara-border)' }}>
                              <td style={{ padding: '0.6rem 0.75rem' }}>
                                <select
                                  value={line.rawMaterialId}
                                  onChange={(e) => handleLineChange(idx, 'rawMaterialId', e.target.value)}
                                  style={{ width: '100%', padding: '0.55rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}
                                  required
                                >
                                  <option value="">-- Chọn phụ liệu trong kho --</option>
                                  {auxiliaryMaterials.map((m) => (
                                    <option key={m._id} value={m._id} disabled={usedElsewhere.has(String(m._id))}>
                                      {m.materialCode} · {m.materialName} ({translateColorVi(m.color) || 'Tiêu chuẩn'} - Tồn khả dụng: {m.availableQty} {formatUnitVi(m.unit)})
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td style={{ padding: '0.6rem 0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                  <input
                                    type="number"
                                    min="0.1"
                                    step="0.1"
                                    placeholder="Nhập số lượng..."
                                    value={line.quantity}
                                    onChange={(e) => handleLineChange(idx, 'quantity', e.target.value)}
                                    style={{ width: '100%', padding: '0.55rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}
                                    required
                                  />
                                  <span style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', whiteSpace: 'nowrap' }}>
                                    {selectedMat ? formatUnitVi(selectedMat.unit) : ''}
                                  </span>
                                </div>
                              </td>
                              <td style={{ padding: '0.6rem 0.75rem' }}>
                                <input
                                  type="text"
                                  placeholder="Ghi chú thêm..."
                                  value={line.note}
                                  onChange={(e) => handleLineChange(idx, 'note', e.target.value)}
                                  style={{ width: '100%', padding: '0.55rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}
                                />
                              </td>
                              <td style={{ padding: '0.6rem 0.75rem', textAlign: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveLine(idx)}
                                  style={{ background: 'none', border: 'none', color: '#c5221f', cursor: 'pointer', padding: '0.3rem' }}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Foot */}
            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--ara-border)', background: 'var(--ara-bg-surface)', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="btn-ara-secondary"
                style={{ padding: '0.55rem 1.1rem' }}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="btn-ara-primary"
                disabled={busy}
                style={{ padding: '0.55rem 1.35rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
              >
                <Send size={15} />
                <span>{busy ? 'Đang gửi...' : 'Gửi yêu cầu tới Quản lý kho'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DETAIL MODAL */}
      {viewingTicket && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          overscrollBehavior: 'contain',
          display: 'grid',
          placeItems: 'center',
          padding: '1rem',
          zIndex: 10000,
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '750px',
            maxWidth: '96vw',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 24px 60px rgba(0,0,0,0.2)',
            overflow: 'hidden',
          }}>
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--ara-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ara-gold)', textTransform: 'uppercase' }}>CHI TIẾT PHIẾU XUẤT</span>
                <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.25rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                  {viewingTicket.ticketCode}
                </h3>
              </div>
              <button type="button" onClick={() => setViewingTicket(null)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--ara-text-muted)' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ background: 'var(--ara-bg-surface)', padding: '1rem', borderRadius: 'var(--radius-sm)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.88rem' }}>
                <div><strong>Mục đích:</strong> {viewingTicket.purpose || 'Cắt may sản xuất'}</div>
                <div><strong>Bộ phận:</strong> {viewingTicket.department || 'XƯỞNG MAY'}</div>
                <div><strong>Người yêu cầu:</strong> {viewingTicket.createdByUserId?.fullName || 'Kỹ thuật viên may'}</div>
                <div>
                  <strong>Trạng thái: </strong>
                  {viewingTicket.status === 'WAITING_SCAN' || viewingTicket.status === 'DRAFT' ? (
                    <span style={{ color: '#b06000', fontWeight: 700 }}>Chờ quản lý kho duyệt</span>
                  ) : viewingTicket.status === 'WAITING_PICKING' ? (
                    <span style={{ color: '#1a73e8', fontWeight: 700 }}>
                      Đã duyệt · Chờ nhân viên lấy hàng {viewingTicket.assignedStaffName ? `(Nhân viên: ${viewingTicket.assignedStaffName})` : ''}
                    </span>
                  ) : viewingTicket.status === 'PICKING' ? (
                    <span style={{ color: '#0d47a1', fontWeight: 700 }}>
                      Đang xuất kho {viewingTicket.assignedStaffName ? `(Nhân viên: ${viewingTicket.assignedStaffName})` : ''}
                    </span>
                  ) : viewingTicket.status === 'WAITING_DISCREPANCY' ? (
                    <span style={{ color: '#c5221f', fontWeight: 700 }}>Chờ xử lý sai lệch</span>
                  ) : viewingTicket.status === 'WAITING_REMNANT_RETURN' ? (
                    <span style={{ color: '#8a4b00', fontWeight: 700 }}>Đã xuất · Chờ chốt / nhập lại vải thừa</span>
                  ) : viewingTicket.status === 'COMPLETED' ? (
                    <span style={{ color: '#137333', fontWeight: 700 }}>
                      ✓ Hoàn thành{receiptCodes(viewingTicket).length ? ` (kết thúc bằng phiếu nhập lại ${receiptCodes(viewingTicket).join(', ')})` : ' (Đã xuất kho nguyên phụ liệu)'}
                    </span>
                  ) : (
                    <span>{formatStatusVi(viewingTicket.status)}</span>
                  )}
                </div>
              </div>

              {/* UC-048 - (A) UC-050, UC-051 - Kết quả vải thừa từng cây đã xuất: phiếu xuất chỉ hoàn tất khi mọi cây đã chốt */}
              {issuedRolls(viewingTicket).length > 0 && (
                <div>
                  <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0.5rem 0' }}>
                    Vải thừa từng cây (ngưỡng nhập lại: {threshold} m)
                  </h4>
                  <div style={{ border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead>
                        <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)' }}>
                          <th style={{ padding: '0.5rem 0.6rem', textAlign: 'left' }}>Cây vải</th>
                          <th style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>Đã xuất</th>
                          <th style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>Thừa dự kiến</th>
                          <th style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>Thừa thực tế</th>
                          <th style={{ padding: '0.5rem 0.6rem', textAlign: 'left' }}>Kết quả</th>
                        </tr>
                      </thead>
                      <tbody>
                        {issuedRolls(viewingTicket).map((r) => (
                          <tr key={r.key} style={{ borderBottom: '1px solid var(--ara-border)' }}>
                            <td style={{ padding: '0.5rem 0.6rem', fontFamily: 'monospace', fontWeight: 700 }}>{r.barcode}</td>
                            <td style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>{r.issued} m</td>
                            <td style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>{r.expectedRemnant != null ? `${r.expectedRemnant} m` : '—'}</td>
                            <td style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>{r.latest ? `${r.latest.measuredRemnantLengthMeters} m` : '—'}</td>
                            <td style={{ padding: '0.5rem 0.6rem' }}>
                              {r.latest ? (
                                <span style={{ fontWeight: 600, color: REMNANT_STATUS[r.latest.status]?.color || 'var(--ara-text)' }}>
                                  {REMNANT_STATUS[r.latest.status]?.label || r.latest.status}
                                  {r.latest.generatedInboundTicketId?.ticketCode ? ` · ${r.latest.generatedInboundTicketId.ticketCode}` : ''}
                                </span>
                              ) : (
                                <span style={{ color: '#b06000', fontWeight: 600 }}>
                                  Chưa ghi nhận vải thừa{r.expectedRemnant != null && r.expectedRemnant >= threshold ? ' · dự kiến phải nhập lại' : ''}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {viewingTicket.status === 'WAITING_REMNANT_RETURN' && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.4rem' }}>
                      Ghi nhận vải thừa tại màn "Cắt vải & thu hồi vải thừa": từ {threshold} m trở lên bắt buộc lập phiếu nhập lại kho, dưới ngưỡng (kể cả 0 m) chốt phế liệu.
                    </div>
                  )}
                </div>
              )}

              <div>
                <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0.5rem 0' }}>Danh sách nguyên phụ liệu yêu cầu</h4>
                <div style={{ border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)' }}>
                        <th style={{ padding: '0.6rem' }}>Mã nguyên phụ liệu</th>
                        <th style={{ padding: '0.6rem' }}>Tên nguyên phụ liệu</th>
                        <th style={{ padding: '0.6rem', textAlign: 'center' }}>Số lượng yêu cầu</th>
                        <th style={{ padding: '0.6rem' }}>Cây vải / Lô kho xuất thực tế</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewingTicket.lines || []).map((l, i) => {
                        const sourcesList = (l.pickedSources && l.pickedSources.length > 0)
                          ? l.pickedSources
                          : (l.designatedSources && l.designatedSources.length > 0)
                          ? l.designatedSources
                          : (l.sources && l.sources.length > 0)
                          ? l.sources
                          : [];

                        return (
                          <tr key={i} style={{ borderBottom: '1px solid var(--ara-border)' }}>
                            <td style={{ padding: '0.6rem', fontFamily: 'monospace', fontWeight: 700 }}>{l.materialCode}</td>
                            <td style={{ padding: '0.6rem' }}>{l.materialName}{l.color ? ` (${translateColorVi(l.color)})` : ''}</td>
                            <td style={{ padding: '0.6rem', textAlign: 'center', fontWeight: 700, color: 'var(--ara-gold)' }}>
                              {l.quantity} {formatUnitVi(l.unit)}
                              {/* UC-047 - Vải: hiển thị số lượng xuất dự kiến và vải thừa dự kiến của dòng */}
                              {l.expectedUsageQty != null && (
                                <div style={{ fontSize: '0.74rem', fontWeight: 500, color: 'var(--ara-text-muted)', marginTop: 3, lineHeight: 1.5 }}>
                                  Xuất dự kiến: <strong style={{ color: 'var(--ara-noir)' }}>{l.expectedUsageQty} {formatUnitVi(l.unit)}</strong><br />
                                  Thừa dự kiến: <strong style={{ color: '#137333' }}>{l.expectedRemnantQty ?? 0} {formatUnitVi(l.unit)}</strong>
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '0.6rem' }}>
                              {sourcesList.length > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                  {sourcesList.map((s, si) => (
                                    <div key={si} style={{ fontSize: '0.78rem', background: '#e6f4ea', color: '#137333', padding: '0.3rem 0.5rem', borderRadius: '4px', border: '1px solid #cce8d4' }}>
                                      Mã vạch: <strong>{s.barcode}</strong> ({s.locationCode || 'Kho nguyên phụ liệu'}{s.rackName ? `, ${s.rackName}` : ''}) · <strong>{s.quantity} {formatUnitVi(l.unit)}</strong>
                                      {/* UC-047 - Dự kiến xuất / thừa của cây, lấy từ cây chỉ định cùng mã vạch */}
                                      {(() => {
                                        const est = (l.designatedSources || []).find((d) => d.barcode === s.barcode && d.expectedUsageQty != null);
                                        return est ? (
                                          <div style={{ color: 'var(--ara-text-muted)', marginTop: 2 }}>
                                            Xuất dự kiến: <strong style={{ color: 'var(--ara-noir)' }}>{est.expectedUsageQty} {formatUnitVi(l.unit)}</strong>
                                            {' · '}Thừa dự kiến: <strong style={{ color: '#137333' }}>{est.expectedRemnantQty ?? 0} {formatUnitVi(l.unit)}</strong>
                                          </div>
                                        ) : null;
                                      })()}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', fontStyle: 'italic' }}>
                                  {viewingTicket.status === 'WAITING_SCAN' ? 'Chưa phân bổ nguồn' : 'Chưa có cây/lô quét thực tế'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--ara-border)', background: 'var(--ara-bg-surface)', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setViewingTicket(null)} className="btn-ara-secondary" style={{ padding: '0.5rem 1rem' }}>
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

