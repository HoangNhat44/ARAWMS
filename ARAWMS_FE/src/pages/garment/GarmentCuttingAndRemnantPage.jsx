/*
 * File: GarmentCuttingAndRemnantPage.jsx
 * Author: Duy Anh & Antigravity
 * Date: 2026-11-06
 * Role: GARMENT_TECHNICIAN (Kỹ thuật viên may / KCS)
 * Description: Garment technicians directly perform fabric cutting, measure remnants, dynamically check threshold from DB, and request remnant return to Warehouse Manager.
 */
import React, { useState, useEffect } from 'react';
import MaterialImageThumb from '../../components/common/MaterialImageThumb';
import {
  Scissors,
  Layers,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Send,
  Trash2,
  HelpCircle,
  FileCheck,
  ChevronRight,
  Database,
  Printer,
  X,
} from 'lucide-react';
import { garmentTechnicalService } from '../../services/garmentTechnicalService';
import RemnantReturnEntry from '../../components/RemnantReturnEntry';
import { useAuth } from '../../hooks/useAuth';
import { translateColorVi } from '../../utils/garmentDisplayVi';

export default function GarmentCuttingAndRemnantPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('CUTTING_QUEUE'); // 'CUTTING_QUEUE' or 'HISTORY'
  const [issuedRolls, setIssuedRolls] = useState([]);
  const [history, setHistory] = useState([]);
  const [threshold, setThreshold] = useState(2.0); // loaded dynamically from DB
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal cutting
  const [selectedRoll, setSelectedRoll] = useState(null);
  const [returnPrefill, setReturnPrefill] = useState(null);
  const [consumedCuttingLengthMeters, setConsumedCuttingLengthMeters] = useState('');
  const [measuredRemnantLengthMeters, setMeasuredRemnantLengthMeters] = useState('');
  const [measuredRemnantWeightKg, setMeasuredRemnantWeightKg] = useState('');

  // Result modal
  const [resultData, setResultData] = useState(null);

  // Chế độ gom vải thừa cùng mã NPL về 1 barcode đại diện
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeMaterialId, setMergeMaterialId] = useState('');
  const [mergeSelectedKeys, setMergeSelectedKeys] = useState([]);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeLengths, setMergeLengths] = useState({});
  const [mergeTargetBarcode, setMergeTargetBarcode] = useState('');
  const [mergeNote, setMergeNote] = useState('');
  const [mergeError, setMergeError] = useState('');
  const [mergeOpKey, setMergeOpKey] = useState('');

  const rollRowKey = (roll) =>
    `${roll.outboundTicketId}:${roll.rollId}:${roll.outboundLineIndex ?? 0}:${roll.outboundSourceIndex ?? 0}`;

  const round3 = (v) => Math.round((Number(v) + Number.EPSILON) * 1000) / 1000;

  // Load rolls, threshold from DB, and history
  // Hàm tải danh sách cuộn vải đã xuất cắt, ngưỡng vải thừa và lịch sử thu hồi
  const loadData = async () => {
    try {
      setLoading(true);
      setError('');
      const [thresholdRes, rollsRes, historyRes] = await Promise.all([
        garmentTechnicalService.remnant.getThreshold(),
        garmentTechnicalService.remnant.getIssuedRolls(),
        garmentTechnicalService.remnant.getHistory(),
      ]);

      const tVal = thresholdRes.data?.data?.thresholdMeters ?? thresholdRes.data?.thresholdMeters;
      if (tVal != null) {
        setThreshold(Number(tVal));
      }

      setIssuedRolls(rollsRes.data?.data || rollsRes.data || []);
      setHistory(historyRes.data?.data || historyRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Không thể tải dữ liệu cuộn vải và ngưỡng hệ thống');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Open Cutting Modal for an issued roll
  // Nút mở modal ghi nhận kết quả cắt vải & đo vải thừa cho từng cuộn
  const handleOpenCutModal = (roll) => {
    setReturnPrefill({
      barcode: roll.rollBarcode, outboundTicketId: roll.outboundTicketId,
      nonce: crypto.randomUUID()
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Submit Cutting and Remnant measurement
  // Nút xác nhận lưu kết quả cắt vải từng cuộn & gửi yêu cầu hoàn vải thừa (nếu đạt ngưỡng)
  const handleSubmitCutting = async (e) => {
    e.preventDefault();
    if (!selectedRoll) return;

    const consumed = Number(consumedCuttingLengthMeters);
    const remnant = Number(measuredRemnantLengthMeters);

    if (Number.isNaN(consumed) || consumed < 0) {
      setError('Vui lòng nhập chiều dài vải đã cắt may (số không âm)');
      return;
    }

    if (Number.isNaN(remnant) || remnant < 0) {
      setError('Vui lòng nhập chiều dài vải thừa đo được (số không âm)');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const payload = {
        outboundTicketId: selectedRoll.outboundTicketId,
        rollId: selectedRoll.rollId,
        consumedCuttingLengthMeters: consumed,
        measuredRemnantLengthMeters: remnant,
        measuredRemnantWeightKg: measuredRemnantWeightKg ? Number(measuredRemnantWeightKg) : undefined,
      };

      const res = await garmentTechnicalService.remnant.recordCutting(payload);
      const data = res.data?.data || res.data;

      setSelectedRoll(null);
      setResultData(data);
      setNotice(data.message);
      loadData();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Lỗi khi ghi nhận cắt vải');
    } finally {
      setBusy(false);
    }
  };

  // GBR-09: Đánh giá trực tiếp chiều dài vải thừa so với ngưỡng thu hồi (mặc định 2.0m) để phân loại nhập lại hay phế liệu
  const remnantValue = Number(measuredRemnantLengthMeters);
  const hasRemnantInput = measuredRemnantLengthMeters !== '' && !Number.isNaN(remnantValue);
  const isAboveThreshold = hasRemnantInput && remnantValue >= threshold;

  // Các nhóm mã NPL có ít nhất 2 cây vải chưa hoàn thành để có thể gom
  const mergeableGroups = React.useMemo(() => {
    const map = new Map();
    for (const r of issuedRolls) {
      if (r.isRecovered) continue;
      const matId = String(r.rawMaterialId || '');
      if (!matId) continue;
      if (!map.has(matId)) {
        map.set(matId, {
          rawMaterialId: matId,
          materialCode: r.materialCode || '',
          materialName: r.materialName || '',
          color: r.color || '',
          widthCm: r.widthCm ?? null,
          gsm: r.gsm ?? null,
          rolls: [],
        });
      }
      map.get(matId).rolls.push(r);
    }
    return [...map.values()].filter((g) => g.rolls.length >= 2);
  }, [issuedRolls]);

  const mergeableMaterialIdSet = React.useMemo(
    () => new Set(mergeableGroups.map((g) => g.rawMaterialId)),
    [mergeableGroups]
  );

  const unrecoveredCount = React.useMemo(
    () => issuedRolls.filter((r) => !r.isRecovered).length,
    [issuedRolls]
  );

  const selectedMergeRolls = React.useMemo(
    () => issuedRolls.filter((r) => mergeSelectedKeys.includes(rollRowKey(r))),
    [issuedRolls, mergeSelectedKeys]
  );

  const exitMergeMode = () => {
    setMergeMode(false);
    setMergeMaterialId('');
    setMergeSelectedKeys([]);
    setShowMergeModal(false);
    setMergeLengths({});
    setMergeTargetBarcode('');
    setMergeNote('');
    setMergeError('');
  };

  // Nút bật/tắt chế độ chọn nhiều cuộn vải để cắt gộp
  const toggleMergeMode = () => {
    if (mergeMode) {
      exitMergeMode();
      return;
    }
    setActiveTab('CUTTING_QUEUE');
    setMergeMode(true);
    setMergeMaterialId('');
    setMergeSelectedKeys([]);
    setMergeError('');
  };

  const toggleMergeRoll = (roll) => {
    if (roll.isRecovered) return;
    const matId = String(roll.rawMaterialId || '');
    const key = rollRowKey(roll);
    setMergeSelectedKeys((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      if (next.length === 0) {
        setMergeMaterialId('');
      } else if (!mergeMaterialId) {
        setMergeMaterialId(matId);
      } else if (prev.includes(key)) {
        // Nếu bỏ chọn hết các cây thuộc mã đang gợi ý, cập nhật mã gợi ý theo cây đầu tiên còn lại
        const firstRemaining = issuedRolls.find((r) => next.includes(rollRowKey(r)));
        if (firstRemaining) setMergeMaterialId(String(firstRemaining.rawMaterialId || ''));
      }
      return next;
    });
  };

  const selectMergeGroup = (group) => {
    setMergeMaterialId(group.rawMaterialId);
    setMergeSelectedKeys(group.rolls.map(rollRowKey));
  };

  // Nút mở modal ghi nhận cắt gộp nhiều cuộn vải cùng loại
  const openMergeModal = () => {
    if (selectedMergeRolls.length < 2) {
      setError('Vui lòng chọn ít nhất 2 cây vải để gom.');
      return;
    }
    const initLengths = {};
    selectedMergeRolls.forEach((r) => {
      initLengths[rollRowKey(r)] = '';
    });
    // Mặc định chọn cây cuối cùng trong danh sách (nhập sớm nhất theo FIFO) hoặc cây đầu tiên làm đại diện
    const earliest = [...selectedMergeRolls].sort(
      (a, b) => new Date(a.issueDate || 0) - new Date(b.issueDate || 0)
    )[0];
    setMergeLengths(initLengths);
    setMergeTargetBarcode(earliest?.rollBarcode || selectedMergeRolls[0].rollBarcode);
    setMergeNote('');
    setMergeError('');
    setMergeOpKey(crypto.randomUUID());
    setShowMergeModal(true);
  };

  // Nút xác nhận lưu kết quả cắt gộp nhiều cuộn & gửi yêu cầu thu hồi vải thừa cho cuộn đại diện
  const handleSubmitMergedReturn = async (e) => {
    e.preventDefault();
    setMergeError('');
    if (selectedMergeRolls.length < 2) {
      setMergeError('Vui lòng chọn ít nhất 2 cây vải cùng mã NPL.');
      return;
    }
    if (!mergeTargetBarcode) {
      setMergeError('Vui lòng chọn 1 mã barcode đại diện sau khi gom.');
      return;
    }
    const sources = [];
    for (const r of selectedMergeRolls) {
      const k = rollRowKey(r);
      const raw = mergeLengths[k];
      const val = Number(raw);
      if (raw === '' || raw == null || !Number.isFinite(val) || val <= 0 || round3(val) !== val) {
        setMergeError(`Vui lòng nhập số mét vải thừa hợp lệ (> 0, tối đa 3 chữ số thập phân) cho cây ${r.rollBarcode}.`);
        return;
      }
      if (val > Number(r.issuedLengthMeters || 0)) {
        setMergeError(`Số mét thừa của cây ${r.rollBarcode} (${val} m) không được vượt quá chiều dài đã xuất (${r.issuedLengthMeters} m).`);
        return;
      }
      sources.push({
        outboundTicketId: r.outboundTicketId,
        outboundLineIndex: r.outboundLineIndex ?? 0,
        outboundSourceIndex: r.outboundSourceIndex ?? 0,
        barcode: r.rollBarcode,
        measuredRemnantLengthMeters: val,
      });
    }

    setBusy(true);
    try {
      const res = await garmentTechnicalService.remnant.recordMergedCutting({
        operationKey: mergeOpKey || crypto.randomUUID(),
        targetRollBarcode: mergeTargetBarcode,
        sources,
        conditionNote: mergeNote.trim(),
      });
      const data = res.data?.data || res.data;
      exitMergeMode();
      setNotice(data.message || 'Đã gom vải thừa và gửi yêu cầu tới Quản lý kho.');
      await loadData();
    } catch (err) {
      setMergeError(err.response?.data?.message || err.message || 'Không thể gửi yêu cầu gom vải thừa.');
    } finally {
      setBusy(false);
    }
  };

  // Filtered rolls (khi bật chế độ gom vải thừa, ẩn toàn bộ các cây đã hoàn tất thu hồi)
  const filteredRolls = issuedRolls.filter((r) => {
    if (mergeMode && r.isRecovered) return false;
    if (!searchTerm) return true;
    const s = searchTerm.toLowerCase();
    return (
      r.rollBarcode.toLowerCase().includes(s) ||
      r.outboundTicketCode.toLowerCase().includes(s) ||
      (r.materialName && r.materialName.toLowerCase().includes(s)) ||
      (r.materialCode && r.materialCode.toLowerCase().includes(s)) ||
      (r.color && r.color.toLowerCase().includes(s)) ||
      (r.widthCm != null && String(r.widthCm).includes(s)) ||
      (r.gsm != null && String(r.gsm).includes(s))
    );
  });

  return (
    <div className="ara-page" style={{ padding: '1.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Toast Messages — luôn nổi lên trên popup/modal */}
      {notice && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          background: '#006c4a',
          color: '#FFFFFF',
          padding: '12px 18px',
          borderRadius: '8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          zIndex: 10050,
          fontSize: '0.9rem',
          fontWeight: 600,
        }}>
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} style={{ background: 'none', border: 'none', color: '#FFF', fontSize: '18px', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {error && (
        <div role="alert" data-no-toast="true" style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          background: '#a31d1d',
          color: '#FFFFFF',
          padding: '12px 18px',
          borderRadius: '8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          zIndex: 10050,
          fontSize: '0.9rem',
          fontWeight: 600,
        }}>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} style={{ background: 'none', border: 'none', color: '#FFF', fontSize: '18px', cursor: 'pointer' }}>×</button>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>

          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--ara-noir)', margin: '0.25rem 0' }}>
            Ghi nhận cắt may & Thu hồi vải thừa hoàn kho
          </h1>

        </div>

        {/* Nút làm mới danh sách cuộn vải chờ cắt & lịch sử thu hồi */}
        <button
          type="button"
          onClick={loadData}
          className="btn-ara-secondary"
          style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.1rem' }}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          <span>Làm mới</span>
        </button>
      </div>

      {/* DYNAMIC THRESHOLD BANNER (Loaded from DB) */}
      <div style={{
        background: 'linear-gradient(135deg, #f8f6f0 0%, #f1ebdc 100%)',
        border: '1.5px solid var(--ara-gold)',
        borderRadius: 'var(--radius-md)',
        padding: '1.1rem 1.4rem',
        marginBottom: '1.5rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '1rem',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '50%',
            background: 'var(--ara-gold)',
            color: '#FFFFFF',
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
          }}>
            <Database size={22} />
          </div>
          <div>

            <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
              Ngưỡng thu hồi vải thừa tối thiểu: <span style={{ color: '#006c4a', fontSize: '1.3rem' }}>{threshold} mét</span>
            </div>
            <div style={{ fontSize: '0.85rem', color: 'var(--ara-text-muted)', marginTop: '0.15rem' }}>
              • Phần vải thừa <strong>≥ {threshold} mét</strong>: Gửi yêu cầu nhập lại; kho xác nhận rồi mới cộng tồn và cấp mã riêng cho khúc rời.
              <br />
              • Phần vải thừa <strong>&lt; {threshold} mét</strong>: Ghi nhận là phế liệu/vụn vải cắt bỏ, không nhập kho.
            </div>
          </div>
        </div>


      </div>

      <RemnantReturnEntry prefill={returnPrefill} onChanged={loadData}
        currentUserId={user?._id || user?.id || '507f1f77bcf86cd799439011'} />

      {/* Tabs Bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '1.25rem',
        flexWrap: 'wrap',
        gap: '1rem',
      }}>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={() => setActiveTab('CUTTING_QUEUE')}
            style={{
              padding: '0.55rem 1.1rem',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.9rem',
              fontWeight: 700,
              border: '1px solid',
              borderColor: activeTab === 'CUTTING_QUEUE' ? 'var(--ara-gold)' : 'var(--ara-border)',
              background: activeTab === 'CUTTING_QUEUE' ? 'var(--ara-gold)' : '#FFFFFF',
              color: activeTab === 'CUTTING_QUEUE' ? '#FFFFFF' : 'var(--ara-text)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
            }}
          >
            <Scissors size={16} />
            <span>Cây vải đã xuất ({issuedRolls.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (mergeMode) exitMergeMode();
              setActiveTab('HISTORY');
            }}
            style={{
              padding: '0.55rem 1.1rem',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.9rem',
              fontWeight: 700,
              border: '1px solid',
              borderColor: activeTab === 'HISTORY' ? 'var(--ara-gold)' : 'var(--ara-border)',
              background: activeTab === 'HISTORY' ? 'var(--ara-gold)' : '#FFFFFF',
              color: activeTab === 'HISTORY' ? '#FFFFFF' : 'var(--ara-text)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
            }}
          >
            <Layers size={16} />
            <span>Lịch sử cắt & Thu hồi vải thừa ({history.length})</span>
          </button>

          {/* Nút bật/tắt chế độ chọn nhiều cuộn vải để cắt gộp */}
          <button
            type="button"
            onClick={toggleMergeMode}
            disabled={unrecoveredCount < 2 && !mergeMode}
            title={unrecoveredCount < 2 ? 'Cần ít nhất 2 cây vải chưa hoàn thành để gom' : 'Gom nhiều cây vải thừa về 1 mã barcode đại diện (ưu tiên gợi ý các cây trùng cả 4 thông số)'}
            style={{
              padding: '0.55rem 1.1rem',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.9rem',
              fontWeight: 700,
              border: '1.5px solid',
              borderColor: mergeMode ? '#141210' : 'var(--ara-gold)',
              background: mergeMode ? '#141210' : '#FAF7F2',
              color: mergeMode ? '#FFFFFF' : '#6E5233',
              cursor: unrecoveredCount < 2 && !mergeMode ? 'not-allowed' : 'pointer',
              opacity: unrecoveredCount < 2 && !mergeMode ? 0.55 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
            }}
          >
            <Layers size={16} />
            <span>{mergeMode ? 'Đang bật: Gom vải thừa (Bấm để hủy)' : 'Gom vải thừa'}</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#FFFFFF', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', padding: '0.4rem 0.8rem', minWidth: '280px' }}>
          <Search size={16} color="var(--ara-text-muted)" />
          <input
            type="text"
            placeholder="Tìm theo mã vạch cuộn vải, phiếu xuất..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ border: 'none', outline: 'none', width: '100%', fontSize: '0.88rem' }}
          />
        </div>
      </div>

      {/* TAB 1: CUTTING QUEUE */}
      {activeTab === 'CUTTING_QUEUE' && (
        <>
          {mergeMode && (
            <div style={{
              background: '#FAF7F2',
              border: '1.5px solid #8A6A46',
              borderRadius: '10px',
              padding: '0.95rem 1.15rem',
              marginBottom: '1rem',
              display: 'grid',
              gap: '0.7rem',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#141210' }}>
                    Chế độ Gom vải thừa về 1 mã barcode đại diện
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#574F46', marginTop: '2px' }}>
                    {mergeMaterialId
                      ? 'Các cây cùng mã NPL (trùng cả 4 thông số) được làm nổi bật làm gợi ý; bạn vẫn có thể tích chọn thêm các loại vải khác để gom chung.'
                      : 'Chọn nhanh 1 nhóm gợi ý cùng mã NPL bên dưới hoặc tích chọn bất kỳ các cây vải chưa hoàn thành nào để gom.'}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {/* Nút mở modal ghi nhận cắt gộp nhiều cuộn vải đã chọn */}
                  <button
                    type="button"
                    onClick={openMergeModal}
                    disabled={selectedMergeRolls.length < 2}
                    className="btn-ara-primary"
                    style={{ padding: '0.5rem 1rem', fontSize: '0.85rem', opacity: selectedMergeRolls.length < 2 ? 0.5 : 1 }}
                  >
                    Tiếp tục gom ({selectedMergeRolls.length} cây) →
                  </button>
                  <button
                    type="button"
                    onClick={exitMergeMode}
                    className="btn-ara-secondary"
                    style={{ padding: '0.5rem 0.9rem', fontSize: '0.85rem' }}
                  >
                    Hủy
                  </button>
                </div>
              </div>
              {mergeableGroups.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#6E5233' }}>Gợi ý cùng mã NPL:</span>
                  {mergeableGroups.map((g) => {
                    const isActive = mergeMaterialId === g.rawMaterialId;
                    return (
                      <button
                        key={g.rawMaterialId}
                        type="button"
                        onClick={() => selectMergeGroup(g)}
                        style={{
                          padding: '0.32rem 0.7rem',
                          borderRadius: '999px',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          border: `1px solid ${isActive ? '#8A6A46' : '#C8B9A6'}`,
                          background: isActive ? '#8A6A46' : '#FFFFFF',
                          color: isActive ? '#FFFFFF' : '#26221E',
                        }}
                      >
                        {g.materialCode} · {g.materialName} ({translateColorVi(g.color) || '—'}) — {g.rolls.length} cây
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div style={{ background: '#FFFFFF', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                {mergeMode && <th style={{ padding: '0.85rem 0.75rem', width: '44px', textAlign: 'center' }}>Chọn</th>}
                <th style={{ padding: '0.85rem 1rem' }}>Mã vạch cuộn vải</th>
                <th style={{ padding: '0.85rem 1rem' }}>Phiếu xuất gốc</th>
                <th style={{ padding: '0.85rem 1rem' }}>Loại vải & Thông số</th>
                <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Chiều dài xuất kho</th>
                <th style={{ padding: '0.85rem 1rem' }}>Trạng thái</th>
                <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filteredRolls.length > 0 ? (
                filteredRolls.map((roll, idx) => {
                  const rKey = rollRowKey(roll);
                  const matId = String(roll.rawMaterialId || '');
                  const canSelectInMerge = mergeMode && !roll.isRecovered;
                  const isSuggestedInMerge = canSelectInMerge && Boolean(mergeMaterialId) && mergeMaterialId === matId;
                  const isCheckedInMerge = mergeMode && mergeSelectedKeys.includes(rKey);
                  const isDimmedInMerge = mergeMode && roll.isRecovered;
                  return (
                  <tr
                    key={rKey || idx}
                    onClick={mergeMode && canSelectInMerge ? () => toggleMergeRoll(roll) : undefined}
                    style={{
                      borderBottom: '1px solid var(--ara-border)',
                      background: isCheckedInMerge
                        ? '#FEF3C7'
                        : isSuggestedInMerge
                          ? '#FFFBEB'
                          : '#FFFFFF',
                      opacity: isDimmedInMerge ? 0.42 : 1,
                      cursor: mergeMode && canSelectInMerge ? 'pointer' : 'default',
                      boxShadow: isSuggestedInMerge ? 'inset 4px 0 0 #8A6A46' : 'none',
                      transition: 'background 0.15s ease, opacity 0.15s ease',
                    }}
                  >
                    {mergeMode && (
                      <td style={{ padding: '1rem 0.75rem', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isCheckedInMerge}
                          disabled={!canSelectInMerge}
                          onChange={() => toggleMergeRoll(roll)}
                          style={{ width: '16px', height: '16px', accentColor: '#8A6A46', cursor: canSelectInMerge ? 'pointer' : 'not-allowed' }}
                        />
                      </td>
                    )}
                    <td style={{ padding: '1rem', fontFamily: 'monospace', fontWeight: 700, color: 'var(--ara-noir)', fontSize: '0.95rem' }}>
                      {roll.rollBarcode}
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <strong style={{ color: 'var(--ara-noir)' }}>{roll.outboundTicketCode}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.15rem' }}>
                        Mục đích: {roll.purpose || 'Cắt may sản xuất'}
                      </div>
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <MaterialImageThumb material={roll} size={38} />
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>{roll.materialName}</span>
                            {roll.materialCode && (
                              <code style={{ fontSize: '0.74rem', padding: '1px 6px', borderRadius: '4px', background: '#F3EDE4', color: '#574F46' }}>
                                {roll.materialCode}
                              </code>
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                            Màu: <strong>{translateColorVi(roll.color) || '—'}</strong>
                            {' · '}Khổ: <strong>{roll.widthCm ? `${roll.widthCm} cm` : '—'}</strong>
                            {' · '}Định lượng: <strong>{roll.gsm ? `${roll.gsm} g/m²` : '—'}</strong>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '1rem', textAlign: 'center', fontWeight: 700, color: 'var(--ara-gold)', fontSize: '1rem' }}>
                      {roll.issuedLengthMeters} mét
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <span style={{
                        display: 'inline-block',
                        padding: '0.25rem 0.65rem',
                        borderRadius: '999px',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        background: roll.isRecovered ? '#e6f4ea' : '#fff0da',
                        color: roll.isRecovered ? '#137333' : '#b06000',
                      }}>
                        {roll.isRecovered ? 'Hoàn thành' : 'Chưa ghi nhận vải thừa'}
                      </span>
                    </td>
                    <td style={{ padding: '1rem', textAlign: 'center' }}>
                      {mergeMode ? (
                        isCheckedInMerge ? (
                          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#92400E' }}>✓ Đã chọn gom</span>
                        ) : isSuggestedInMerge ? (
                          <span style={{
                            display: 'inline-block', padding: '2px 8px', borderRadius: '999px',
                            fontSize: '0.74rem', fontWeight: 700, background: '#EFE6DA', color: '#6E5233', border: '1px solid #D4B48C'
                          }}>
                            ★ Gợi ý cùng mã
                          </span>
                        ) : canSelectInMerge ? (
                          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#574F46' }}>Có thể chọn gom</span>
                        ) : (
                          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#94A3B8' }}>Đã hoàn tất</span>
                        )
                      ) : roll.isRecovered ? (
                        <span style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)', fontWeight: 600 }}>
                          Đã hoàn tất
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOpenCutModal(roll)}
                          className="btn-ara-primary"
                          /* Nút mở modal cắt vải & chốt vải thừa cho cuộn vải */
                          style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        >
                          <Scissors size={14} /> Tra nguồn / trả vải
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={mergeMode ? '7' : '6'} style={{ padding: '3rem', textAlign: 'center', color: 'var(--ara-text-muted)' }}>
                    <Layers size={36} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                    <div>Hiện không có cuộn vải nào trong hàng chờ cắt.</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* TAB 2: HISTORY */}
      {activeTab === 'HISTORY' && (
        <div style={{ background: '#FFFFFF', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '0.85rem 1rem' }}>Mã biên bản thu hồi</th>
                <th style={{ padding: '0.85rem 1rem' }}>Cuộn vải & Phiếu xuất gốc</th>
                <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Chiều dài xuất → Đã cắt</th>
                <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Vải thừa đo được</th>
                <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Ngưỡng áp dụng</th>
                <th style={{ padding: '0.85rem 1rem' }}>Kết quả & Phiếu gửi Quản lý kho</th>
                <th style={{ padding: '0.85rem 1rem' }}>Người thực hiện</th>
              </tr>
            </thead>
            <tbody>
              {history.length > 0 ? (
                history.map((h) => {
                  const isFullyConsumed = h.status === 'FULLY_CONSUMED';
                  const isNoReturn = h.status === 'NO_RETURN_DAMAGED';
                  const isScrapped = h.status === 'SCRAPPED_BELOW_THRESHOLD';
                  const isRestocked = !isScrapped && !isNoReturn && !isFullyConsumed;
                  return (
                    <tr key={h._id} style={{ borderBottom: '1px solid var(--ara-border)' }}>
                      <td style={{ padding: '1rem', fontFamily: 'monospace', fontWeight: 700, color: 'var(--ara-noir)' }}>
                        {h.requestCode}
                      </td>
                      <td style={{ padding: '1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem' }}>
                          <MaterialImageThumb material={h.rawMaterialId} size={38} />
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600 }}>{h.originalRollId?.rollBarcode || h.sourceBarcode || '—'}</span>
                              {h.isMergedReturn && (
                                <span style={{
                                  fontSize: '0.7rem', fontWeight: 700, padding: '1px 6px', borderRadius: '999px',
                                  background: '#EFE6DA', color: '#6E5233', border: '1px solid #D4B48C'
                                }}>
                                  GOM {h.mergedSources?.length || 0} CÂY
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)' }}>
                              Phiếu xuất: {h.outboundTicketId?.ticketCode || '—'} · {h.rawMaterialId?.materialName || ''}
                              {h.rawMaterialId?.materialCode ? ` (${h.rawMaterialId.materialCode})` : ''}
                            </div>
                            {h.isMergedReturn && h.mergedSources?.length > 0 && (
                              <div style={{ fontSize: '0.75rem', color: '#6E5233', marginTop: '0.2rem' }}>
                                Gộp từ: {h.mergedSources.map((s) => `${s.rollBarcode} (${s.measuredRemnantLengthMeters}m)`).join(' + ')}
                              </div>
                            )}
                            {h.rawMaterialId && (
                              <div style={{ fontSize: '0.76rem', color: 'var(--ara-text-muted)', marginTop: '0.15rem' }}>
                                Màu: {translateColorVi(h.rawMaterialId.color) || '—'}
                                {' · '}Khổ: {h.rawMaterialId.widthCm ? `${h.rawMaterialId.widthCm} cm` : '—'}
                                {' · '}Định lượng: {h.rawMaterialId.gsm ? `${h.rawMaterialId.gsm} g/m²` : '—'}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '1rem', textAlign: 'center' }}>
                        <strong>{h.issuedLengthMeters} mét</strong> → Đã cắt: <strong>{h.consumedCuttingLengthMeters} mét</strong>
                      </td>
                      <td style={{ padding: '1rem', textAlign: 'center', fontWeight: 700, color: isNoReturn ? '#b42318' : isRestocked ? '#006c4a' : '#5f6368', fontSize: '0.95rem' }}>
                        {h.measuredRemnantLengthMeters} mét
                        {h.measuredRemnantWeightKg ? ` (${h.measuredRemnantWeightKg}kg)` : ''}
                      </td>
                      <td style={{ padding: '1rem', textAlign: 'center', fontWeight: 600, color: 'var(--ara-text-muted)' }}>
                        ≥ {h.appliedThresholdMeters} mét
                      </td>
                      <td style={{ padding: '1rem' }}>
                        {isFullyConsumed ? (
                          <div>
                            <span style={{
                              display: 'inline-block',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '4px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              background: '#e6f4ea',
                              color: '#137333',
                            }}>
                              ✓ ĐÃ SẢN XUẤT HẾT (KHÔNG CÒN VẢI THỪA)
                            </span>
                            {h.conditionNote && (
                              <div style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)', marginTop: '0.2rem' }}>
                                Ghi chú: {h.conditionNote}
                              </div>
                            )}
                          </div>
                        ) : isNoReturn ? (
                          <div>
                            <span style={{
                              display: 'inline-block',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '4px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              background: '#fef3f2',
                              color: '#b42318',
                              border: '1px solid #fecdca',
                            }}>
                              ✕ KHÔNG NHẬP LẠI KHO (VẢI HỎNG)
                            </span>
                            <div style={{ fontSize: '0.8rem', color: '#7a271a', marginTop: '0.25rem' }}>
                              <strong>Lý do:</strong> {h.conditionNote || 'Không có ghi chú'}
                            </div>
                          </div>
                        ) : isRestocked ? (
                          <div>
                            <span style={{
                              display: 'inline-block',
                              padding: '0.2rem 0.55rem',
                              borderRadius: '4px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              background: '#e6f4ea',
                              color: '#137333',
                            }}>
                              ✓ ĐẠT NGƯỠNG → YÊU CẦU NHẬP LẠI KHO
                            </span>
                            <div style={{ fontSize: '0.8rem', color: 'var(--ara-noir)', marginTop: '0.2rem' }}>
                              Phiếu nhập: <strong>{h.generatedInboundTicketId?.ticketCode || h.requestCode || 'THVL-...'}</strong>
                              {h.generatedRemnantRollId?.rollBarcode && (
                                <span> · Cuộn thừa: <code>{h.generatedRemnantRollId.rollBarcode}</code></span>
                              )}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#b06000', fontStyle: 'italic' }}>
                              (Chờ Quản lý kho duyệt & cất kệ)
                            </div>
                          </div>
                        ) : (
                          <span style={{
                            display: 'inline-block',
                            padding: '0.2rem 0.55rem',
                            borderRadius: '4px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            background: '#f1f3f4',
                            color: '#5f6368',
                          }}>
                            DƯỚI NGƯỠNG → PHẾ LIỆU / VỤN CẮT BỎ
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '1rem' }}>
                        <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{h.technicianId?.fullName || 'Kỹ thuật viên may'}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                          {h.createdAt ? new Date(h.createdAt).toLocaleDateString('vi-VN') : '—'}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="7" style={{ padding: '3rem', textAlign: 'center', color: 'var(--ara-text-muted)' }}>
                    Chưa có biên bản thu hồi vải thừa nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* CUTTING MODAL */}
      {selectedRoll && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(3px)',
          display: 'grid',
          placeItems: 'center',
          padding: '1rem',
          zIndex: 10000,
        }}>
          <form
            onSubmit={handleSubmitCutting}
            style={{
              background: '#FFFFFF',
              borderRadius: 'var(--radius-md)',
              width: '620px',
              maxWidth: '96vw',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 24px 60px rgba(0,0,0,0.2)',
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--ara-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ara-gold)', textTransform: 'uppercase' }}>KỸ THUẬT VIÊN CẮT MAY</span>
                <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.25rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                  Ghi nhận cắt vải & đo đạc phần thừa
                </h3>
              </div>
              <button type="button" onClick={() => setSelectedRoll(null)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--ara-text-muted)' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Roll Overview */}
              <div style={{ background: 'var(--ara-bg-surface)', padding: '1rem', borderRadius: 'var(--radius-sm)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.88rem' }}>
                <div>Mã cuộn vải: <strong style={{ fontFamily: 'monospace' }}>{selectedRoll.rollBarcode}</strong></div>
                <div>Loại vải: <strong>{selectedRoll.materialName}</strong></div>
                <div>Phiếu xuất gốc: <strong>{selectedRoll.outboundTicketCode}</strong></div>
                <div>Tổng chiều dài đã xuất: <strong style={{ color: 'var(--ara-gold)' }}>{selectedRoll.issuedLengthMeters} mét</strong></div>
              </div>

              {/* Form Inputs */}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  1. Chiều dài thực tế đã cắt may (mét) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  placeholder="Ví dụ: 42.5"
                  value={consumedCuttingLengthMeters}
                  onChange={(e) => setConsumedCuttingLengthMeters(e.target.value)}
                  style={{ width: '100%', padding: '0.65rem 0.8rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '1rem' }}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  2. Chiều dài phần vải thừa còn lại đo được (mét) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  placeholder="Ví dụ: 7.5"
                  value={measuredRemnantLengthMeters}
                  onChange={(e) => setMeasuredRemnantLengthMeters(e.target.value)}
                  style={{ width: '100%', padding: '0.65rem 0.8rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '1rem' }}
                  required
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  3. Khối lượng phần vải thừa (kg, tùy chọn)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  placeholder="Ví dụ: 1.8"
                  value={measuredRemnantWeightKg}
                  onChange={(e) => setMeasuredRemnantWeightKg(e.target.value)}
                  style={{ width: '100%', padding: '0.65rem 0.8rem', border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.9rem' }}
                />
              </div>

              {/* LIVE DYNAMIC THRESHOLD CHECK INDICATOR */}
              {hasRemnantInput && (
                <div style={{
                  padding: '1rem',
                  borderRadius: 'var(--radius-sm)',
                  border: `1.5px solid ${isAboveThreshold ? '#006c4a' : '#d97706'}`,
                  background: isAboveThreshold ? '#e6f4ea' : '#fffbeb',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '0.95rem', color: isAboveThreshold ? '#006c4a' : '#b45309' }}>
                    {isAboveThreshold ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                    <span>
                      {isAboveThreshold
                        ? `✓ ĐẠT NGƯỠNG QUY ĐỊNH (${remnantValue} mét ≥ ${threshold} mét)`
                        : `⚠ DƯỚI NGƯỠNG QUY ĐỊNH (${remnantValue} mét < ${threshold} mét)`}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: isAboveThreshold ? '#137333' : '#92400e', marginTop: '0.35rem' }}>
                    {isAboveThreshold
                      ? `Phần vải thừa đủ chuẩn tái sử dụng. Khi bấm xác nhận, hệ thống sẽ tự động tạo cuộn vải thừa mới và gửi phiếu yêu cầu nhập lại kho cho Quản lý kho phê duyệt.`
                      : `Phần vải thừa không đủ chuẩn tái sử dụng. Hệ thống sẽ ghi nhận vào báo cáo phế liệu/vụn cắt hao hụt (không tạo phiếu nhập kho).`}
                  </div>
                </div>
              )}
            </div>

            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--ara-border)', background: 'var(--ara-bg-surface)', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => setSelectedRoll(null)}
                className="btn-ara-secondary"
                style={{ padding: '0.55rem 1.1rem' }}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="btn-ara-primary"
                disabled={busy}
                style={{ padding: '0.55rem 1.35rem', display: 'flex', alignItems: 'center', gap: '0.4rem', background: isAboveThreshold ? '#006c4a' : undefined, borderColor: isAboveThreshold ? '#006c4a' : undefined }}
              >
                <Scissors size={15} />
                <span>{busy ? 'Đang ghi nhận...' : isAboveThreshold ? 'Xác nhận & Gửi yêu cầu nhập kho' : 'Xác nhận ghi nhận cắt'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RESULT MODAL */}
      {resultData && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(3px)',
          display: 'grid',
          placeItems: 'center',
          padding: '1rem',
          zIndex: 10000,
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '540px',
            maxWidth: '96vw',
            padding: '1.75rem',
            boxShadow: '0 24px 60px rgba(0,0,0,0.2)',
          }}>
            <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '50%',
                background: resultData.isAboveThreshold ? '#e6f4ea' : '#fef7e0',
                color: resultData.isAboveThreshold ? '#137333' : '#b06000',
                display: 'grid',
                placeItems: 'center',
                margin: '0 auto 0.75rem',
              }}>
                {resultData.isAboveThreshold ? <CheckCircle2 size={32} /> : <AlertTriangle size={32} />}
              </div>
              <h3 style={{ fontSize: '1.3rem', fontWeight: 700, margin: 0, color: 'var(--ara-noir)' }}>
                {resultData.isAboveThreshold ? 'Đã gửi yêu cầu nhập lại vải thừa!' : 'Đã ghi nhận cắt & phế liệu'}
              </h3>
              <p style={{ fontSize: '0.88rem', color: 'var(--ara-text-muted)', margin: '0.35rem 0 0' }}>
                {resultData.message}
              </p>
            </div>

            {resultData.isAboveThreshold && (
              <div style={{
                background: 'var(--ara-bg-surface)',
                borderRadius: 'var(--radius-sm)',
                padding: '1rem',
                marginBottom: '1.25rem',
                fontSize: '0.88rem',
                display: 'grid',
                gap: '0.5rem',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Mã cuộn vải thừa mới:</span>
                  <strong style={{ fontFamily: 'monospace' }}>{resultData.remnantRoll?.rollBarcode}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Phiếu yêu cầu nhập kho:</span>
                  <strong style={{ color: 'var(--ara-gold)' }}>{resultData.inboundTicket?.ticketCode}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Người phê duyệt:</span>
                  <strong>Quản lý kho</strong>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setResultData(null)}
                className="btn-ara-primary"
                style={{ width: '100%', padding: '0.65rem' }}
              >
                Đã hiểu & Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL GOM VẢI THỪA */}
      {showMergeModal && selectedMergeRolls.length >= 2 && (() => {
        const targetRoll = selectedMergeRolls.find((r) => r.rollBarcode === mergeTargetBarcode) || selectedMergeRolls[0];
        const distinctMatCount = new Set(selectedMergeRolls.map((r) => String(r.rawMaterialId || ''))).size;
        const totalMergedMeters = round3(
          selectedMergeRolls.reduce((sum, r) => {
            const v = Number(mergeLengths[rollRowKey(r)]);
            return sum + (Number.isFinite(v) && v > 0 ? v : 0);
          }, 0)
        );
        const meetsThreshold = totalMergedMeters >= threshold;
        return (
          <div style={{
            position: 'fixed', inset: 0, background: 'rgba(20, 18, 16, 0.56)',
            backdropFilter: 'blur(2px)', display: 'grid', placeItems: 'center',
            padding: '1rem', zIndex: 10020,
          }}>
            <form
              onSubmit={handleSubmitMergedReturn}
              style={{
                background: '#FFFFFF', borderRadius: '14px', width: 'min(860px, 100%)',
                maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
                border: '1px solid #E3D9CD', boxShadow: '0 24px 64px rgba(20, 18, 16, 0.25)',
              }}
            >
              <div style={{
                padding: '1.1rem 1.4rem', background: '#FAF7F2', borderBottom: '1px solid #E3D9CD',
                display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem',
              }}>
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#8A6A46' }}>
                    {distinctMatCount > 1 ? `GOM VẢI THỪA (${distinctMatCount} LOẠI VẢI KHÁC MÃ NPL)` : 'GOM VẢI THỪA CÙNG MÃ NGUYÊN PHỤ LIỆU'}
                  </div>
                  <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.15rem', fontWeight: 700, color: '#141210' }}>
                    Gom {selectedMergeRolls.length} cây vải về 1 mã barcode đại diện
                  </h3>
                  <div style={{ fontSize: '0.82rem', color: '#574F46', marginTop: '0.25rem' }}>
                    Mã NPL đại diện: <strong>{targetRoll.materialName}</strong> ({targetRoll.materialCode}) · Màu: <strong>{translateColorVi(targetRoll.color) || '—'}</strong>
                    {' · '}Khổ: <strong>{targetRoll.widthCm ? `${targetRoll.widthCm} cm` : '—'}</strong>
                    {' · '}Định lượng: <strong>{targetRoll.gsm ? `${targetRoll.gsm} g/m²` : '—'}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMergeModal(false)}
                  style={{ border: '1px solid #E3D9CD', background: '#FFFFFF', borderRadius: '8px', width: '32px', height: '32px', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
                >
                  <X size={16} />
                </button>
              </div>

              <div style={{ padding: '1.2rem 1.4rem', overflowY: 'auto', display: 'grid', gap: '1rem' }}>
                {mergeError && (
                  <div style={{ padding: '0.7rem 0.9rem', borderRadius: '8px', background: '#FCE4E4', border: '1px solid #EDA1A1', color: '#A62626', fontSize: '0.85rem', fontWeight: 600 }}>
                    {mergeError}
                  </div>
                )}

                <div style={{ border: '1px solid #E3D9CD', borderRadius: '10px', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ background: '#FAF7F2', borderBottom: '1px solid #E3D9CD', color: '#574F46', fontSize: '0.73rem', textTransform: 'uppercase' }}>
                        <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center', width: '125px' }}>Mã đại diện</th>
                        <th style={{ padding: '0.7rem 0.85rem', textAlign: 'left' }}>Mã vạch cây vải</th>
                        <th style={{ padding: '0.7rem 0.85rem', textAlign: 'left' }}>Phiếu xuất gốc</th>
                        <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>Đã xuất</th>
                        <th style={{ padding: '0.7rem 0.85rem', textAlign: 'left', width: '185px' }}>Số mét thừa thực tế *</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedMergeRolls.map((r) => {
                        const k = rollRowKey(r);
                        const isTarget = mergeTargetBarcode === r.rollBarcode;
                        const val = mergeLengths[k] ?? '';
                        const numVal = Number(val);
                        const over = val !== '' && Number.isFinite(numVal) && numVal > Number(r.issuedLengthMeters || 0);
                        return (
                          <tr key={k} style={{ borderBottom: '1px solid #F3EDE4', background: isTarget ? '#FFFBEB' : '#FFFFFF' }}>
                            <td style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', fontSize: '0.76rem', fontWeight: 700, color: isTarget ? '#8A6A46' : '#786E63' }}>
                                <input
                                  type="radio"
                                  name="merge-target-barcode"
                                  checked={isTarget}
                                  onChange={() => setMergeTargetBarcode(r.rollBarcode)}
                                  style={{ accentColor: '#8A6A46' }}
                                />
                                {isTarget ? 'Đại diện' : 'Gộp vào'}
                              </label>
                            </td>
                            <td style={{ padding: '0.7rem 0.85rem' }}>
                              <div style={{ fontFamily: 'monospace', fontWeight: 700, color: '#141210' }}>{r.rollBarcode}</div>
                              <div style={{ fontSize: '0.74rem', color: '#574F46' }}>
                                {r.materialName} ({r.materialCode}) · {translateColorVi(r.color) || '—'}
                              </div>
                              <div style={{ fontSize: '0.73rem', color: isTarget ? '#1E6B47' : '#786E63' }}>
                                {isTarget ? 'Giữ mã này để nhập lại kho' : 'Coi như đã sử dụng hết / đã gộp'}
                              </div>
                            </td>
                            <td style={{ padding: '0.7rem 0.85rem', color: '#26221E', fontWeight: 600 }}>
                              {r.outboundTicketCode}
                            </td>
                            <td style={{ padding: '0.7rem 0.85rem', textAlign: 'right', fontWeight: 600, color: '#574F46' }}>
                              {r.issuedLengthMeters} m
                            </td>
                            <td style={{ padding: '0.7rem 0.85rem' }}>
                              <input
                                type="number"
                                min="0.001"
                                max={r.issuedLengthMeters}
                                step="0.001"
                                required
                                placeholder={`≤ ${r.issuedLengthMeters} m`}
                                value={val}
                                onChange={(ev) => setMergeLengths((prev) => ({ ...prev, [k]: ev.target.value }))}
                                style={{
                                  width: '100%', padding: '0.45rem 0.65rem', borderRadius: '6px',
                                  border: `1px solid ${over ? '#A62626' : '#C8B9A6'}`, fontSize: '0.88rem',
                                }}
                              />
                              {over && (
                                <div style={{ fontSize: '0.72rem', color: '#A62626', marginTop: '2px' }}>
                                  Vượt quá {r.issuedLengthMeters} m đã xuất
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div style={{
                  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem',
                  background: '#FAF7F2', border: '1px solid #E3D9CD', borderRadius: '10px', padding: '0.9rem 1rem',
                }}>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#8A6A46', textTransform: 'uppercase' }}>Mã barcode đại diện</div>
                    <div style={{ fontFamily: 'monospace', fontSize: '1rem', fontWeight: 700, color: '#141210', marginTop: '2px' }}>{mergeTargetBarcode}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#8A6A46', textTransform: 'uppercase' }}>Tổng mét vải thừa sau gom</div>
                    <div style={{ fontSize: '1.05rem', fontWeight: 700, color: meetsThreshold ? '#1E6B47' : '#9A5B06', marginTop: '2px' }}>
                      {totalMergedMeters} mét {meetsThreshold ? `(≥ ngưỡng ${threshold} m)` : `(< ngưỡng ${threshold} m → phế liệu)`}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#8A6A46', textTransform: 'uppercase' }}>Cây phụ còn lại ({selectedMergeRolls.length - 1} cây)</div>
                    <div style={{ fontSize: '0.82rem', color: '#574F46', marginTop: '2px' }}>Tự động chốt coi như đã sử dụng hết</div>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#26221E', marginBottom: '0.35rem' }}>
                    Ghi chú gom vải thừa (tùy chọn)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    placeholder={`VD: Gom ${selectedMergeRolls.length} khúc vải thừa về mã ${mergeTargetBarcode}`}
                    value={mergeNote}
                    onChange={(ev) => setMergeNote(ev.target.value)}
                    style={{ width: '100%', padding: '0.55rem 0.75rem', border: '1px solid #C8B9A6', borderRadius: '8px', fontSize: '0.88rem' }}
                  />
                </div>
              </div>

              <div style={{
                padding: '0.9rem 1.4rem', background: '#FAF7F2', borderTop: '1px solid #E3D9CD',
                display: 'flex', justifyContent: 'flex-end', gap: '0.6rem',
              }}>
                <button type="button" className="btn-ara-secondary" onClick={() => setShowMergeModal(false)} disabled={busy}>
                  Quay lại
                </button>
                <button type="submit" className="btn-ara-primary" disabled={busy}>
                  {busy ? 'Đang gửi…' : `Gửi 1 yêu cầu gom (${totalMergedMeters} m) tới Quản lý kho`}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}

