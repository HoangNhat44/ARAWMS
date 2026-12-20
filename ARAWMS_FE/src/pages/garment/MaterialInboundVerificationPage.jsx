/*
 * File: MaterialInboundVerificationPage.jsx
 * Role: GARMENT_TECHNICIAN (Kỹ thuật viên may / KCS)
 * Description: Tiếp nhận kế hoạch nhập nguyên phụ liệu từ Kế toán, hiển thị mỗi kế hoạch là 1 hàng với các đợt nhập phân rã,
 *              thực hiện nghiệm thu KCS từng đợt hoặc toàn bộ, đối soát số lượng và lập phiếu yêu cầu nhập kho gửi Quản lý kho duyệt.
 */
import React, { useState, useEffect, useMemo } from 'react';
import { extractErrorMessage, toastError } from '../../utils/globalToast';
import { useSearchParams } from 'react-router-dom';
import { extractInboundLineRolls } from '../../utils/fabricRollDisplay';
import MaterialImageThumb from '../../components/common/MaterialImageThumb';
import {
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Search,
  Filter,
  ArrowRight,
  ShieldAlert,
  ShieldCheck,
  Plus,
  RefreshCw,
  Package,
  Calendar,
  User,
  Truck,
  Eye,
  Check,
  X,
  Send,
  Layers,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Lock,
  XCircle,
  History,
} from 'lucide-react';
import garmentTechnicalService from '../../services/garmentTechnicalService';
import { formatStatusVi, formatUnitVi, translateColorVi } from '../../utils/garmentDisplayVi';
import { useRealtimeRefresh } from '../../hooks/useRealtimeRefresh';
import DirectMaterialInboundModal from '../../components/garment/DirectMaterialInboundModal';

export default function MaterialInboundVerificationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const initialTicketIdParam = searchParams.get('ticketId') || '';
  const handledTicketIdRef = React.useRef('');
  const [activeTab, setActiveTab] = useState(initialTabParam === 'REQUESTS' ? 'REQUESTS' : 'PLANS'); // 'PLANS' | 'REQUESTS'
  const [detailLightboxUrl, setDetailLightboxUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [plans, setPlans] = useState([]);
  const [requests, setRequests] = useState([]);
  const [stats, setStats] = useState({
    totalPlans: 0,
    totalScheduled: 0,
    totalInspection: 0,
    totalVerified: 0,
    totalDeviation: 0,
  });

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Accordion state for multi-batch plans in main table
  const [expandedPlanIds, setExpandedPlanIds] = useState(new Set());

  // Accordion state for multi-version families in main table
  const [expandedFamilies, setExpandedFamilies] = useState(new Set());
  const toggleExpandFamily = (rootKey) => {
    setExpandedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(rootKey)) next.delete(rootKey);
      else next.add(rootKey);
      return next;
    });
  };

  // Options for dropdowns
  const [options, setOptions] = useState({
    suppliers: [],
    materials: [],
    contracts: [],
    locations: [],
  });

  // Modal: View Plan Details (with all batches)
  const [selectedPlanForDetail, setSelectedPlanForDetail] = useState(null);
  const [planVersionsForDetail, setPlanVersionsForDetail] = useState([]);
  const [selectedTicketForDetail, setSelectedTicketForDetail] = useState(null);

  // Modal: Verify Plan / Specific Batch
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [selectedBatch, setSelectedBatch] = useState(null);
  const [verificationItems, setVerificationItems] = useState([]);
  const [isMatched, setIsMatched] = useState(true);
  const [deviationSummary, setDeviationSummary] = useState('');
  const [supplierDeliveryCode, setSupplierDeliveryCode] = useState('');
  const [createInboundRequest, setCreateInboundRequest] = useState(true);
  const [modalAlert, setModalAlert] = useState(null);

  // Modal: Direct Request
  const [showDirectModal, setShowDirectModal] = useState(false);

  // Notification message
  const [alertBanner, setAlertBanner] = useState(null);
  const alertTimerRef = React.useRef(null);

  const showAlert = (type, message) => {
    setAlertBanner({ type, message });
    if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
    alertTimerRef.current = setTimeout(() => setAlertBanner(null), 6000);
  };

  const showModalAlert = (type, message) => {
    setModalAlert({ type, message });
    showAlert(type, message);
  };

  // Toggle expansion of batches for a plan
  const toggleExpandPlan = (planId) => {
    setExpandedPlanIds((prev) => {
      const next = new Set(prev);
      if (next.has(planId)) next.delete(planId);
      else next.add(planId);
      return next;
    });
  };

  // Load initial options
  useEffect(() => {
    garmentTechnicalService.inbound.getOptions()
      .then((res) => {
        if (res?.data) {
          setOptions(res.data);
        }
      })
      .catch((err) => toastError(extractErrorMessage(err, 'Không thể tải danh mục nguyên phụ liệu.')));
  }, []);

  // Fetch data
  // Tự tải lại khi role khác thay đổi dữ liệu liên quan (không cần reload trang)
  useRealtimeRefresh(['arawms-inbound-plan-realtime', 'arawms-material-request-realtime', 'arawms-material-inbound-realtime'], () => fetchData());
  // Hàm tải danh sách kế hoạch nhập nguyên phụ liệu và phiếu yêu cầu nhập kho
  const fetchData = async () => {
    setLoading(true);
    try {
      if (activeTab === 'PLANS') {
        const res = await garmentTechnicalService.inbound.getPlans({
          status: statusFilter,
          search: searchQuery,
        });
        if (res?.data) {
          setPlans(res.data.plans || []);
          if (res.data.stats) setStats(res.data.stats);
        }
      } else {
        const res = await garmentTechnicalService.inbound.getRequests({
          status: statusFilter,
          search: searchQuery,
        });
        if (res?.data) {
          setRequests(res.data || []);
          if (initialTicketIdParam && handledTicketIdRef.current !== initialTicketIdParam) {
            const matched = (res.data || []).find((t) => String(t._id) === String(initialTicketIdParam));
            if (matched) {
              handledTicketIdRef.current = initialTicketIdParam;
              setSelectedTicketForDetail(matched);
              const nextParams = new URLSearchParams(searchParams);
              nextParams.delete('ticketId');
              setSearchParams(nextParams, { replace: true });
            }
          }
        }
      }
    } catch (err) {
      showAlert('error', err.message || 'Không thể tải dữ liệu từ máy chủ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialTabParam === 'REQUESTS' || initialTicketIdParam) {
      setActiveTab('REQUESTS');
    }
  }, [initialTabParam, initialTicketIdParam]);

  useEffect(() => {
    fetchData();
  }, [activeTab, statusFilter]);

  // Kiểm tra kế hoạch/hợp đồng chỉ xem: đã có bản mới, đã hủy hoặc đã chấm dứt
  const isPlanReadOnly = (plan) => {
    if (!plan) return false;
    if (['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status)) return true;
    if (plan.supersededByPlanId) return true;

    const cStatus = plan.contractId?.status;
    if (cStatus && ['DRAFT_FRAMEWORK', 'PENDING_OWNER_APPROVAL', 'SUPERSEDED', 'CANCELLED', 'TERMINATED'].includes(cStatus)) return true;
    if (plan.contractId?.isLatestVersion === false) return true;

    return false;
  };

  const getReadOnlyReason = (plan) => {
    if (!plan) return '';
    const cStatus = plan.contractId?.status;
    if (['DRAFT_FRAMEWORK', 'PENDING_OWNER_APPROVAL'].includes(cStatus)) {
      return 'Hợp đồng chưa được kích hoạt hoạt động';
    }
    if (plan.status === 'RESOLVED_SUPERSEDED' || cStatus === 'SUPERSEDED' || plan.contractId?.isLatestVersion === false) {
      return 'Hợp đồng / Kế hoạch đã có phiên bản mới thay thế';
    }
    if (plan.status === 'CANCELLED' || cStatus === 'CANCELLED') {
      return 'Hợp đồng / Kế hoạch đã bị hủy';
    }
    if (cStatus === 'TERMINATED') {
      return 'Hợp đồng kinh tế đã chấm dứt';
    }
    return '';
  };

  // Group plans into families by planBaseCode (rootKey)
  const groupedPlanFamilies = useMemo(() => {
    const familiesMap = new Map();

    (plans || []).forEach((plan) => {
      const fullContract = typeof plan.contractId === 'object' && plan.contractId !== null
        ? plan.contractId
        : null;
      if (
        ['RESOLVED_SUPERSEDED', 'CANCELLED'].includes(plan.status) ||
        plan.supersededByPlanId ||
        ['DRAFT_FRAMEWORK', 'PENDING_OWNER_APPROVAL', 'TERMINATED', 'CANCELLED', 'SUPERSEDED'].includes(fullContract?.status) ||
        fullContract?.isLatestVersion === false
      ) {
        return;
      }

      const planBaseCode = (plan.planCode || '').replace(/-V\d+$/i, '').trim().toUpperCase();
      const contractBaseCode = (fullContract?.contractCode || '').replace(/-V\d+$/i, '').trim().toUpperCase();

      // Ưu tiên gom theo mã kế hoạch gốc (bỏ hậu tố -V\d+), tiếp theo là mã hợp đồng gốc
      const rootKey = planBaseCode || contractBaseCode || String(plan._id || plan.id);

      if (!familiesMap.has(rootKey)) {
        familiesMap.set(rootKey, {
          rootKey,
          baseCode: planBaseCode,
          contract: fullContract,
          contractCode: fullContract?.contractCode || '—',
          supplierName:
            plan.supplierId?.supplierName ||
            fullContract?.supplierId?.supplierName ||
            'Nhà cung ứng',
          supplierCode:
            plan.supplierId?.supplierCode ||
            fullContract?.supplierId?.supplierCode ||
            '',
          isTerminated: fullContract?.status === 'TERMINATED',
          versions: [],
        });
      }
      familiesMap.get(rootKey).versions.push(plan);
    });

    const families = Array.from(familiesMap.values()).map((fam) => {
      fam.versions.sort((a, b) => {
        const vA = Number(a.versionNumber) || 1;
        const vB = Number(b.versionNumber) || 1;
        if (vB !== vA) return vB - vA;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
      fam.totalVersions = fam.versions.length;
      fam.hasMultipleVersions = fam.totalVersions > 1;

      // Phiên bản đại diện: ưu tiên bản chưa thay thế/hủy, nếu không lấy bản mới nhất
      fam.primaryPlan =
        fam.versions.find((v) => v.status !== 'RESOLVED_SUPERSEDED' && v.status !== 'CANCELLED') ||
        fam.versions[0];

      fam.baseCode = (fam.primaryPlan.planCode || '').replace(/-V\d+$/i, '');
      if (!fam.baseCode && fam.versions[0]) {
        fam.baseCode = (fam.versions[0].planCode || '').replace(/-V\d+$/i, '');
      }

      if (fam.primaryPlan?.contractId) {
        const pContract = typeof fam.primaryPlan.contractId === 'object'
          ? fam.primaryPlan.contractId
          : null;
        if (pContract?.contractCode) {
          fam.contractCode = pContract.contractCode;
          fam.contract = pContract;
        }
      }

      return fam;
    });

    // Sắp xếp mặc định từ mới đến cũ
    families.sort((a, b) => {
      const timeA = new Date(a.primaryPlan?.createdAt || a.primaryPlan?.scheduledDeliveryDate || 0).getTime();
      const timeB = new Date(b.primaryPlan?.createdAt || b.primaryPlan?.scheduledDeliveryDate || 0).getTime();
      return timeB - timeA;
    });

    return families;
  }, [plans]);

  // Handle open Detail Modal for a plan and its versions
  // Nút xem chi tiết kế hoạch nhập nguyên phụ liệu (hỗ trợ chuyển phiên bản kế hoạch)
  const handleOpenDetailModal = (plan, familyVersions = null) => {
    setSelectedPlanForDetail(plan);
    if (familyVersions && familyVersions.length > 0) {
      setPlanVersionsForDetail(familyVersions);
    } else {
      const planBaseCode = (plan.planCode || '').replace(/-V\d+$/i, '').trim().toUpperCase();
      const pRootId = String(plan.rootPlanId?._id || plan.rootPlanId || '');
      const matchedVersions = (plans || []).filter((p) => {
        const bCode = (p.planCode || '').replace(/-V\d+$/i, '').trim().toUpperCase();
        const rId = String(p.rootPlanId?._id || p.rootPlanId || '');
        return (pRootId && (rId === pRootId || String(p._id) === pRootId)) || (bCode === planBaseCode);
      }).sort((a, b) => (Number(b.versionNumber) || 1) - (Number(a.versionNumber) || 1));
      setPlanVersionsForDetail(matchedVersions.length > 0 ? matchedVersions : [plan]);
    }
  };

  const handleSwitchDetailVersion = (versionPlan) => {
    if (!versionPlan) return;
    setSelectedPlanForDetail(versionPlan);
  };

  // Open Verify Modal for a plan or a specific batch of that plan
  // Nút mở form đối soát & kiểm định nguyên phụ liệu theo kế hoạch nhập
  const openVerifyModal = (plan, batch = null) => {
    if (isPlanReadOnly(plan)) {
      showAlert('warning', `${getReadOnlyReason(plan)}. Phiên bản này chỉ lưu trữ dữ liệu đối soát, không thể thực hiện nghiệm thu kiểm định.`);
      return;
    }
    setModalAlert(null);

    let targetBatch = batch;
    if (!targetBatch && Array.isArray(plan.batches) && plan.batches.length > 0) {
      if (plan.batches.length === 1) {
        targetBatch = plan.batches[0];
      } else {
        targetBatch = plan.batches.find((b) => b.status === 'SCHEDULED' || b.status === 'IN_INSPECTION') || plan.batches[0];
      }
    }

    setSelectedPlan(plan);
    setSelectedBatch(targetBatch);

    const verificationSource = targetBatch?.technicianVerification || plan.technicianVerification;
    setSupplierDeliveryCode(targetBatch?.deliveryNote || plan.deliveryNote || '');
    const initialMatched = verificationSource?.isMatchedWithPlan ?? true;
    setIsMatched(initialMatched);
    setDeviationSummary(verificationSource?.deviationSummary || '');
    // Chỉ mặc định gửi yêu cầu nhập kho khi lô khớp kế hoạch; khi có sai lệch, KTV phải chủ động tick
    setCreateInboundRequest(initialMatched);

    // Populate verification items for this batch or root plan
    const rawItems = targetBatch?.expectedItems && targetBatch.expectedItems.length > 0
      ? targetBatch.expectedItems
      : (plan.expectedItems || []);

    const items = [];
    rawItems.forEach((item) => {
      const planned = Number(item.plannedQty) || 0;
      const passed = Number(item.actualVerifiedPassedQty);
      const defective = Number(item.actualDefectiveOrShortQty) || 0;
      const rawMatId = item.rawMaterialId?._id || item.rawMaterialId;

      // 1. Tìm các cuộn trong item hiện tại (selectedRolls hoặc rollDetails)
      let rolls = (Array.isArray(item.selectedRolls) && item.selectedRolls.length > 0)
        ? [...item.selectedRolls]
        : (Array.isArray(item.rollDetails) && item.rollDetails.length > 0 ? [...item.rollDetails] : []);

      // 2. Nếu đợt này rolls rỗng, tìm trong plan.expectedItems gốc của mặt hàng này
      if (rolls.length === 0 && Array.isArray(plan.expectedItems)) {
        const rootItem = plan.expectedItems.find(
          (ri) => String(ri.rawMaterialId?._id || ri.rawMaterialId) === String(rawMatId)
        );
        const rootRolls = rootItem?.selectedRolls || rootItem?.rollDetails || [];
        if (rootRolls.length > 0) {
          if (targetBatch && plan.batches && plan.batches.length > 1) {
            const batchIdx = (targetBatch.batchNumber || 1) - 1;
            const startIdx = Math.floor((batchIdx * rootRolls.length) / plan.batches.length);
            const endIdx = Math.floor(((batchIdx + 1) * rootRolls.length) / plan.batches.length);
            rolls = rootRolls.slice(startIdx, Math.max(startIdx + 1, endIdx));
          } else {
            rolls = [...rootRolls];
          }
        }
      }

      // 3. Dự phòng: nếu vẫn chưa có cuộn riêng lẻ nhưng plannedQty > 0 và là vải cuộn (METER/KG hoặc tên có vải/thun)
      if (rolls.length === 0 && planned > 0) {
        const unit = String(item.rawMaterialId?.unit || item.unitSnapshot || '').toUpperCase();
        const matName = String(item.rawMaterialId?.materialName || '').toLowerCase();
        if (['METER', 'MET', 'M', 'KG', 'KILOGRAM', 'ROLL'].includes(unit) || matName.includes('vải') || matName.includes('thun')) {
          rolls = [
            {
              rollIndex: 1,
              rollCode: 'C-01',
              rollQty: 1,
              lengthMeters: planned,
              weightKg: planned,
              note: 'Cuộn tiêu chuẩn',
            },
          ];
        }
      }

      // 4. Tách từng cuộn vải (kể cả khi rollQty > 1) thành các hàng riêng lẻ để KTV kiểm định độc lập
      const expandedRolls = [];
      let seq = 1;
      rolls.forEach((r) => {
        const rQty = Math.max(1, Math.floor(Number(r.rollQty ?? 1) || 1));
        const rLen = Number(r.lengthMeters || r.weightKg || 0);
        for (let k = 0; k < rQty; k++) {
          const baseCode = r.rollCode
            ? (rQty > 1 ? `${r.rollCode}-${k + 1}` : r.rollCode)
            : `C-${String(seq).padStart(2, '0')}`;
          expandedRolls.push({
            rollCode: baseCode,
            rollIndex: seq,
            plannedQty: rLen,
            note: r.note || '',
          });
          seq += 1;
        }
      });

      const expandedSum = expandedRolls.reduce((s, r) => s + r.plannedQty, 0);
      const canSplitByRoll = expandedRolls.length > 0 && Math.abs(expandedSum - planned) < 0.01;

      if (canSplitByRoll) {
        let remainingPassed = passed > 0
          ? passed
          : (item.actualVerifiedPassedQty === 0 && defective > 0 ? 0 : planned);
        let remainingDefective = defective;

        expandedRolls.forEach((r) => {
          const rollPlanned = r.plannedQty;
          let rollPassed = rollPlanned;
          let rollDefective = 0;

          if (remainingDefective > 0) {
            rollPassed = Math.min(rollPlanned, Math.max(0, remainingPassed));
            rollDefective = Math.max(0, Math.round((rollPlanned - rollPassed) * 1000) / 1000);
            remainingPassed = Math.max(0, Math.round((remainingPassed - rollPassed) * 1000) / 1000);
            remainingDefective = Math.max(0, Math.round((remainingDefective - rollDefective) * 1000) / 1000);
          }

          items.push({
            rawMaterialId: rawMatId,
            material: item.rawMaterialId,
            unitSnapshot: item.unitSnapshot,
            rollCode: r.rollCode,
            rollIndex: r.rollIndex,
            totalRollsInMaterial: expandedRolls.length,
            rollNote: r.note,
            plannedQty: rollPlanned,
            actualVerifiedPassedQty: rollPassed,
            actualDefectiveOrShortQty: rollDefective,
            defectReason: rollDefective > 0 ? (item.defectReason || '') : '',
          });
        });
      } else {
        items.push({
          rawMaterialId: rawMatId,
          material: item.rawMaterialId,
          unitSnapshot: item.unitSnapshot,
          rollCode: null,
          rollIndex: null,
          totalRollsInMaterial: 0,
          rollNote: '',
          plannedQty: planned,
          actualVerifiedPassedQty: passed > 0 ? passed : (item.actualVerifiedPassedQty === 0 && defective > 0 ? 0 : planned),
          actualDefectiveOrShortQty: defective,
          defectReason: item.defectReason || '',
        });
      }
    });
    setVerificationItems(items);
  };

  // Handle item change in Verify Modal
  const handleItemVerifyChange = (index, field, value) => {
    const updated = [...verificationItems];
    const currentItem = { ...updated[index] };

    if (field === 'defectReason') {
      currentItem.defectReason = value;
    } else if (field === 'actualVerifiedPassedQty' || field === 'actualDefectiveOrShortQty') {
      const planned = Number(currentItem.plannedQty) || 0;
      const otherField =
        field === 'actualVerifiedPassedQty'
          ? 'actualDefectiveOrShortQty'
          : 'actualVerifiedPassedQty';

      if (value === '') {
        currentItem[field] = '';
        currentItem[otherField] = planned;
      } else {
        const rawNum = Math.max(0, Number(value) || 0);
        const clamped = Math.min(planned, rawNum);
        const remaining = Math.max(0, Math.round((planned - clamped) * 1000) / 1000);
        currentItem[field] = clamped;
        currentItem[otherField] = remaining;
      }
    } else {
      currentItem[field] = value === '' ? '' : Math.max(0, Number(value) || 0);
    }

    updated[index] = currentItem;

    // Auto-detect mismatch if defect > 0 or passed != planned
    let hasDeviation = false;
    const defectLines = [];
    updated.forEach((it) => {
      const p = Number(it.actualVerifiedPassedQty) || 0;
      const d = Number(it.actualDefectiveOrShortQty) || 0;
      const pl = Number(it.plannedQty) || 0;
      if (d > 0 || p !== pl) {
        hasDeviation = true;
        const baseName = it.material?.materialName || it.materialCodeSnapshot || 'Nguyên phụ liệu';
        const name = it.rollCode ? `${baseName} (${it.rollCode})` : baseName;
        const reason = it.defectReason ? ` (${it.defectReason})` : '';
        defectLines.push(`${name}: Kế hoạch ${pl}, Thực đạt ${p}, Lỗi/thiếu ${d}${reason}`);
      }
    });
    if (hasDeviation) {
      setIsMatched(false);
      setCreateInboundRequest(false);
      // Tự động điền hoặc cập nhật tóm tắt sai lệch nếu đang trống hoặc đang dùng mẫu tự sinh
      if ((!deviationSummary.trim() || deviationSummary.startsWith('Biên bản sai lệch kiểm định:')) && defectLines.length > 0) {
        setDeviationSummary(`Biên bản sai lệch kiểm định: ${defectLines.join('; ')}`);
      }
    } else {
      setIsMatched(true);
      setCreateInboundRequest(true);
      if (deviationSummary.startsWith('Biên bản sai lệch kiểm định:')) {
        setDeviationSummary('');
      }
    }

    setVerificationItems(updated);
  };

  // Submit Verification
  // Nút xác nhận gửi kết quả đối soát kế hoạch nhập & tạo yêu cầu nhập kho NPL
  const submitVerification = async () => {
    if (!selectedPlan) return;
    setModalAlert(null);

    // Ràng buộc bảo toàn số lượng: thực đạt + lỗi/thiếu phải bằng đúng số lượng kế hoạch của từng dòng/cuộn
    for (let i = 0; i < verificationItems.length; i++) {
      const it = verificationItems[i];
      const planned = Number(it.plannedQty) || 0;
      const passed = Number(it.actualVerifiedPassedQty) || 0;
      const defective = Number(it.actualDefectiveOrShortQty) || 0;
      const total = Math.round((passed + defective) * 1000) / 1000;
      const baseName = it.material?.materialName || `Dòng #${i + 1}`;
      const matName = it.rollCode ? `${baseName} - ${it.rollCode}` : baseName;
      if (Math.abs(total - planned) >= 0.001) {
        const msg = `Mặt hàng [${matName}]: Tổng số lượng thực đạt (${passed}) + số lượng lỗi/thiếu (${defective}) = ${total}, không khớp với số lượng kế hoạch (${planned}). Vui lòng điều chỉnh để tổng đúng bằng ${planned}.`;
        showModalAlert('error', msg);
        return;
      }
    }

    // Tự động sinh biên bản tóm tắt sai lệch nếu người dùng chưa nhập
    let finalDeviationSummary = deviationSummary.trim();
    if (!isMatched && !finalDeviationSummary) {
      const defectLines = verificationItems
        .filter((it) => Number(it.actualDefectiveOrShortQty) > 0 || Number(it.actualVerifiedPassedQty) !== Number(it.plannedQty))
        .map((it) => {
          const baseName = it.material?.materialName || it.materialCodeSnapshot || 'Nguyên phụ liệu';
          const name = it.rollCode ? `${baseName} (${it.rollCode})` : baseName;
          const planned = Number(it.plannedQty) || 0;
          const passed = Number(it.actualVerifiedPassedQty) || 0;
          const short = Number(it.actualDefectiveOrShortQty) || 0;
          const reason = it.defectReason ? ` (${it.defectReason})` : '';
          return `${name}: Kế hoạch ${planned}, Thực đạt ${passed}, Lỗi/thiếu ${short}${reason}`;
        });
      finalDeviationSummary = defectLines.length > 0
        ? `Biên bản sai lệch kiểm định: ${defectLines.join('; ')}`
        : 'Phát hiện sai lệch số lượng / chất lượng khi kiểm định thực tế tại cửa kho';
      setDeviationSummary(finalDeviationSummary);
    }

    // Gộp các dòng cuộn cùng nguyên phụ liệu lại theo rawMaterialId để gửi đúng chuẩn API backend
    const aggregatedMap = new Map();
    verificationItems.forEach((it) => {
      const key = String(it.rawMaterialId);
      const passed = Number(it.actualVerifiedPassedQty) || 0;
      const defective = Number(it.actualDefectiveOrShortQty) || 0;
      const reason = String(it.defectReason || '').trim();
      const formattedReason = reason ? (it.rollCode ? `[${it.rollCode}] ${reason}` : reason) : '';

      if (!aggregatedMap.has(key)) {
        aggregatedMap.set(key, {
          rawMaterialId: it.rawMaterialId,
          actualVerifiedPassedQty: passed,
          actualDefectiveOrShortQty: defective,
          defectReasons: formattedReason ? [formattedReason] : [],
        });
      } else {
        const prev = aggregatedMap.get(key);
        prev.actualVerifiedPassedQty = Math.round((prev.actualVerifiedPassedQty + passed) * 1000) / 1000;
        prev.actualDefectiveOrShortQty = Math.round((prev.actualDefectiveOrShortQty + defective) * 1000) / 1000;
        if (formattedReason) prev.defectReasons.push(formattedReason);
      }
    });

    setActionLoading(true);
    try {
      const payload = {
        batchNumber: selectedBatch?.batchNumber,
        batchId: selectedBatch?._id,
        verifiedItems: Array.from(aggregatedMap.values()).map((agg) => ({
          rawMaterialId: agg.rawMaterialId,
          actualVerifiedPassedQty: agg.actualVerifiedPassedQty,
          actualDefectiveOrShortQty: agg.actualDefectiveOrShortQty,
          defectReason: agg.defectReasons.join('; '),
        })),
        isMatchedWithPlan: isMatched,
        deviationSummary: finalDeviationSummary,
        supplierDeliveryCode: supplierDeliveryCode.trim(),
        createInboundRequest: createInboundRequest,
      };

      const res = await garmentTechnicalService.inbound.verifyPlan(selectedPlan._id, payload);
      const batchTitleInfo = selectedBatch
        ? ` (Đợt ${selectedBatch.batchNumber}/${selectedPlan.totalBatches || selectedPlan.batches?.length || 1})`
        : '';

      showAlert(
        'success',
        isMatched
          ? `Đã nghiệm thu kiểm định thành công${batchTitleInfo} và gửi Phiếu yêu cầu nhập kho (${res?.data?.ticket?.ticketCode || 'Phiếu nhập'}) tới Quản lý kho!`
          : `Đã ghi nhận sai lệch kiểm định cho kế hoạch ${selectedPlan.planCode}${batchTitleInfo} và gửi thông báo tức thời tới bộ phận Kế toán!${res?.data?.ticket?.ticketCode ? ` Đã gửi phần đạt kiểm định tới Quản lý kho (${res.data.ticket.ticketCode}).` : ''}`
      );

      setSelectedPlan(null);
      setSelectedBatch(null);
      setModalAlert(null);

      // Refresh list
      await fetchData();

      // If Detail Modal is open, update its state with the fresh plan
      if (selectedPlanForDetail && res?.data?.plan) {
        setSelectedPlanForDetail(res.data.plan);
      }
    } catch (err) {
      showModalAlert('error', err.response?.data?.message || err.message || 'Lỗi khi gửi nghiệm thu kiểm định');
    } finally {
      setActionLoading(false);
    }
  };

  // Status badge renderers
  const renderPlanStatusBadge = (plan) => {
    if (plan.status === 'RESOLVED_SUPERSEDED' || plan.contractId?.status === 'SUPERSEDED' || plan.contractId?.isLatestVersion === false) {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#F3F4F6', color: '#4B5563', border: '1px solid #D1D5DB', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <FileText size={13} color="#6B7280" /> Đã có bản mới (Chỉ xem)
        </span>
      );
    }
    if (plan.status === 'CANCELLED' || plan.contractId?.status === 'CANCELLED' || plan.contractId?.status === 'TERMINATED') {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <XCircle size={13} /> {plan.contractId?.status === 'TERMINATED' ? 'Đã chấm dứt (Chỉ xem)' : 'Đã hủy (Chỉ xem)'}
        </span>
      );
    }
    if (plan.status === 'SCHEDULED') {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#FEF3C7', color: '#92400E', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <Clock size={13} /> Chờ kiểm định nghiệm thu
        </span>
      );
    }
    if (plan.status === 'IN_INSPECTION') {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#DBEAFE', color: '#1E40AF', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <RefreshCw size={13} /> Đang nghiệm thu ({plan.completedBatchesCount || 0}/{plan.totalBatches || 1} đợt)
        </span>
      );
    }
    if (plan.status === 'VERIFIED_MATCHED') {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#D1FAE5', color: '#065F46', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <CheckCircle2 size={13} /> Đã nghiệm thu khớp
        </span>
      );
    }
    if (plan.status === 'DEVIATION_REPORTED') {
      return (
        <span style={{ padding: '0.25rem 0.6rem', borderRadius: '4px', background: '#FEE2E2', color: '#991B1B', fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <AlertTriangle size={13} /> Có sai lệch kiểm định
        </span>
      );
    }
    return <span style={{ fontSize: '0.78rem' }}>{formatStatusVi(plan.status)}</span>;
  };

  const renderBatchStatusBadge = (status) => {
    switch (status) {
      case 'VERIFIED_MATCHED':
        return (
          <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#D1FAE5', color: '#065F46', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <CheckCircle2 size={12} /> Đã nghiệm thu khớp
          </span>
        );
      case 'DEVIATION_REPORTED':
        return (
          <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#FEE2E2', color: '#991B1B', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <AlertTriangle size={12} /> Có sai lệch kiểm định
          </span>
        );
      case 'IN_INSPECTION':
        return (
          <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#DBEAFE', color: '#1E40AF', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <RefreshCw size={12} /> Đang kiểm định
          </span>
        );
      case 'SCHEDULED':
      default:
        return (
          <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#FEF3C7', color: '#92400E', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <Clock size={12} /> Chờ kiểm định nghiệm thu
          </span>
        );
    }
  };

  return (
    <div style={{ maxWidth: '1440px', margin: '0 auto', padding: '1.75rem 1.25rem', width: '100%', minHeight: '85vh' }}>
      {/* Alert Notification — luôn nổi lên trên mọi popup/modal */}
      {alertBanner && (
        <div
          role="alert"
          data-no-toast="true"
          style={{
            position: 'fixed',
            top: '1.25rem',
            right: '1.25rem',
            zIndex: 10050,
            maxWidth: '520px',
            width: 'calc(100vw - 2.5rem)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.9rem 1.2rem',
            borderRadius: 'var(--radius-md)',
            background: alertBanner.type === 'error' ? '#FDF2F2' : '#F1F8F5',
            border: `1px solid ${alertBanner.type === 'error' ? '#F87171' : '#34D399'}`,
            color: alertBanner.type === 'error' ? '#991B1B' : '#065F46',
            fontSize: '0.92rem',
            fontWeight: 500,
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.18)',
          }}
        >
          {alertBanner.type === 'error' ? <ShieldAlert size={20} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={20} style={{ flexShrink: 0 }} />}
          <div style={{ flex: 1 }}>{alertBanner.message}</div>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit', flexShrink: 0 }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.25rem 0.75rem',
            background: 'rgba(138, 106, 70, 0.12)',
            color: 'var(--ara-gold)',
            borderRadius: '20px',
            fontSize: '0.78rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            marginBottom: '0.4rem',
          }}>
            <ClipboardCheck size={14} /> Kỹ thuật xưởng · Kiểm định Nguyên Phụ Liệu
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--ara-noir)', margin: 0 }}>
            Kế Hoạch & Nghiệm Thu Nhập Nguyên Phụ Liệu
          </h1>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          {/* Nút làm mới danh sách kế hoạch nhập & yêu cầu nhập NPL */}
          <button
            type="button"
            className="btn-ara-secondary"
            onClick={fetchData}
            title="Làm mới dữ liệu"
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <RefreshCw size={15} className={loading ? 'spinning' : ''} /> Làm mới
          </button>
          {/* Nút mở modal tạo yêu cầu nhập nguyên phụ liệu mua trực tiếp */}
          <button
            type="button"
            className="btn-ara-primary"
            onClick={() => setShowDirectModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <Plus size={16} /> Tạo yêu cầu nhập nguyên phụ liệu
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
        gap: '1rem',
        marginBottom: '1.5rem',
      }}>
        <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--ara-border)', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
            Tổng kế hoạch nhận
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--ara-noir)', marginTop: '0.2rem' }}>
            {stats.totalPlans}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-light)', marginTop: '0.2rem' }}>
            Từ phân hệ Kế toán & Mua hàng
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #FCD34D', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ fontSize: '0.8rem', color: '#B45309', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <Calendar size={14} /> Chờ kiểm định đối soát
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700, color: '#B45309', marginTop: '0.2rem' }}>
            {stats.totalScheduled}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#92400E', marginTop: '0.2rem' }}>
            Cần kiểm tra hàng thực tế
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #93C5FD', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ fontSize: '0.8rem', color: '#1D4ED8', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <Layers size={14} /> Đang kiểm tra theo đợt
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700, color: '#1D4ED8', marginTop: '0.2rem' }}>
            {stats.totalInspection}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#1E40AF', marginTop: '0.2rem' }}>
            Đang nghiệm thu dở dang
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #6EE7B7', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ fontSize: '0.8rem', color: '#047857', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <CheckCircle2 size={14} /> Đã nghiệm thu khớp
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700, color: '#047857', marginTop: '0.2rem' }}>
            {stats.totalVerified}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#065F46', marginTop: '0.2rem' }}>
            Khớp 100% kế hoạch, đã gửi kho
          </div>
        </div>

        <div style={{ background: '#FFFFFF', padding: '1.1rem', borderRadius: 'var(--radius-md)', border: '1px solid #FCA5A5', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ fontSize: '0.8rem', color: '#B91C1C', textTransform: 'uppercase', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <AlertTriangle size={14} /> Báo cáo có sai lệch
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 700, color: '#B91C1C', marginTop: '0.2rem' }}>
            {stats.totalDeviation}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#991B1B', marginTop: '0.2rem' }}>
            Lỗi ngoại quan / thiếu số lượng
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{
        display: 'flex',
        borderBottom: '2px solid var(--ara-border)',
        marginBottom: '1.25rem',
        gap: '1.5rem',
      }}>
        <button
          type="button"
          onClick={() => setActiveTab('PLANS')}
          style={{
            background: 'none',
            border: 'none',
            padding: '0.75rem 0.2rem',
            fontSize: '0.98rem',
            fontWeight: activeTab === 'PLANS' ? 700 : 500,
            color: activeTab === 'PLANS' ? 'var(--ara-noir)' : 'var(--ara-text-muted)',
            borderBottom: activeTab === 'PLANS' ? '3px solid var(--ara-gold)' : '3px solid transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <Calendar size={17} /> Kế hoạch nhập từ Kế toán
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('REQUESTS')}
          style={{
            background: 'none',
            border: 'none',
            padding: '0.75rem 0.2rem',
            fontSize: '0.98rem',
            fontWeight: activeTab === 'REQUESTS' ? 700 : 500,
            color: activeTab === 'REQUESTS' ? 'var(--ara-noir)' : 'var(--ara-text-muted)',
            borderBottom: activeTab === 'REQUESTS' ? '3px solid var(--ara-gold)' : '3px solid transparent',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <Truck size={17} /> Yêu cầu nhập kho đã gửi Quản lý kho
        </button>
      </div>

      {/* Filter Toolbar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        background: '#FFFFFF',
        padding: '0.9rem 1.25rem',
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--ara-border)',
        marginBottom: '1.25rem',
        gap: '1rem',
        flexWrap: 'wrap',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, minWidth: '260px' }}>
          <Search size={17} color="var(--ara-text-muted)" />
          <input
            type="text"
            className="input-search"
            placeholder={activeTab === 'PLANS' ? "Tìm theo mã kế hoạch, ghi chú, đợt..." : "Tìm mã phiếu, vận đơn..."}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && fetchData()}
            style={{ width: '100%', border: 'none', outline: 'none', fontSize: '0.92rem' }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.85rem', color: 'var(--ara-text-muted)' }}>Trạng thái:</span>
          <select
            className="select-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              padding: '0.45rem 0.8rem',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--ara-border)',
              fontSize: '0.88rem',
              background: '#FFFFFF',
            }}
          >
            <option value="ALL">Tất cả trạng thái</option>
            {activeTab === 'PLANS' ? (
              <>
                <option value="SCHEDULED">Chờ kiểm định nghiệm thu</option>
                <option value="IN_INSPECTION">Đang nghiệm thu theo đợt</option>
                <option value="VERIFIED_MATCHED">Đã nghiệm thu khớp</option>
                <option value="DEVIATION_REPORTED">Báo cáo có sai lệch</option>
              </>
            ) : (
              <>
                <option value="READY_TO_CONFIRM">Chờ Quản lý kho xác nhận</option>
                <option value="COMPLETED">Đã nhập kho xong</option>
                <option value="CANCELLED">Đã hủy</option>
              </>
            )}
          </select>
        </div>
      </div>

      {/* Main Content Area */}
      {activeTab === 'PLANS' ? (
        /* TAB 1: Material Inbound Plans */
        <div style={{ background: '#FFFFFF', borderRadius: 'var(--radius-md)', border: '1px solid var(--ara-border)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="table-ara" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
              <thead>
                <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Mã Kế Hoạch & Đợt Nhập</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Nhà Cung Cấp</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Hợp Đồng</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Ngày Hẹn Giao</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Số Loại Vật Tư</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Kế Toán Lập</th>
                  <th style={{ padding: '0.9rem 1.1rem' }}>Trạng Thái Kiểm Định</th>
                  <th style={{ padding: '0.9rem 1.1rem', textAlign: 'right' }}>Thao Tác</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                      <RefreshCw size={24} className="spinning" style={{ margin: '0 auto 0.5rem' }} />
                      <div>Đang tải danh sách kế hoạch...</div>
                    </td>
                  </tr>
                ) : plans.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                      <FileText size={32} style={{ margin: '0 auto 0.5rem', opacity: 0.5 }} />
                      <div>Không tìm thấy kế hoạch nhập nguyên phụ liệu nào</div>
                    </td>
                  </tr>
                ) : (
                  groupedPlanFamilies.map((family) => {
                    const plan = family.primaryPlan;
                    const isFamilyExpanded = expandedFamilies.has(family.rootKey);
                    const isExpanded = expandedPlanIds.has(plan._id);
                    const isPending = plan.status === 'SCHEDULED' || plan.status === 'IN_INSPECTION';

                    return (
                      <React.Fragment key={family.rootKey}>
                        <tr style={{
                          borderBottom: isExpanded || isFamilyExpanded ? 'none' : '1px solid var(--ara-border-subtle)',
                          background: isFamilyExpanded ? 'rgba(2, 132, 199, 0.03)' : isExpanded ? 'rgba(159, 131, 101, 0.04)' : undefined,
                          transition: 'background 0.2s',
                        }}>
                          {/* Col 1: Plan Code + Version Badge + Batch Tag */}
                          <td style={{ padding: '1rem 1.1rem', fontWeight: 700, color: 'var(--ara-noir)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                onClick={() => handleOpenDetailModal(plan, family.versions)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  cursor: 'pointer',
                                  fontFamily: 'monospace',
                                  fontSize: '0.95rem',
                                  color: 'var(--ara-gold)',
                                  textDecoration: 'underline',
                                  fontWeight: 700,
                                }}
                                title="Nhấn để xem chi tiết kế hoạch & các phiên bản"
                              >
                                {family.baseCode || plan.planCode}
                              </button>

                              {/* Version Tag */}
                              {family.hasMultipleVersions ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleExpandFamily(family.rootKey);
                                  }}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    padding: '2px 7px',
                                    borderRadius: '12px',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                    border: '1px solid #CBD5E1',
                                    background: isFamilyExpanded ? '#0F172A' : '#F1F5F9',
                                    color: isFamilyExpanded ? '#FFFFFF' : '#334155',
                                    cursor: 'pointer',
                                  }}
                                  title="Nhấn để mở rộng/thu gọn lịch sử các phiên bản kế hoạch này"
                                >
                                  Phiên bản {plan.versionNumber || 1} ({family.totalVersions} phiên bản)
                                  {isFamilyExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                </button>
                              ) : (
                                <span style={{
                                  fontSize: '0.72rem',
                                  padding: '2px 6px',
                                  background: '#F1F5F9',
                                  color: '#475569',
                                  borderRadius: '4px',
                                  fontWeight: 700,
                                }}>
                                  v{plan.versionNumber || 1}
                                </span>
                              )}

                              {/* Batches Tag */}
                              {plan.hasMultipleBatches ? (
                                <span style={{
                                  fontSize: '0.74rem',
                                  background: 'rgba(159, 131, 101, 0.15)',
                                  color: 'var(--ara-gold)',
                                  padding: '0.15rem 0.5rem',
                                  borderRadius: '4px',
                                  fontWeight: 700,
                                  border: '1px solid rgba(159, 131, 101, 0.3)',
                                  whiteSpace: 'nowrap',
                                }}>
                                  Gồm {plan.totalBatches} đợt ({plan.completedBatchesCount}/{plan.totalBatches} đợt xong)
                                </span>
                              ) : (
                                <span style={{
                                  fontSize: '0.72rem',
                                  background: '#F3F4F6',
                                  color: '#6B7280',
                                  padding: '0.15rem 0.45rem',
                                  borderRadius: '4px',
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                }}>
                                  1 đợt giao
                                </span>
                              )}
                            </div>

                            {plan.deliveryNote && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', fontWeight: 400, marginTop: '4px', maxWidth: '320px' }}>
                                {plan.deliveryNote}
                              </div>
                            )}
                          </td>

                          {/* Col 2: Supplier */}
                          <td style={{ padding: '1rem 1.1rem' }}>
                            <div style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>
                              {family.supplierName}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                              {family.supplierCode} {plan.supplierId?.phone ? `· ${plan.supplierId.phone}` : ''}
                            </div>
                          </td>

                          {/* Col 3: Contract */}
                          <td style={{ padding: '1rem 1.1rem' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--ara-gold)' }}>
                                {family.contractCode}
                              </span>
                              {plan.contractId?.versionNumber > 1 && (
                                <span style={{
                                  fontSize: '0.68rem',
                                  background: '#EFF6FF',
                                  color: '#1D4ED8',
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  fontWeight: 700,
                                  width: 'fit-content'
                                }}>
                                  Hợp đồng v{plan.contractId.versionNumber}
                                </span>
                              )}
                              {['SUPERSEDED'].includes(plan.contractId?.status) && (
                                <span style={{
                                  fontSize: '0.68rem',
                                  color: '#6B7280',
                                  background: '#F3F4F6',
                                  border: '1px solid #E5E7EB',
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  width: 'fit-content',
                                  fontWeight: 600
                                }}>
                                  Đã có hợp đồng mới
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Col 4: Scheduled Delivery Date */}
                          <td style={{ padding: '1rem 1.1rem' }}>
                            {plan.scheduledDeliveryDate ? (
                              <span>{new Date(plan.scheduledDeliveryDate).toLocaleDateString('vi-VN')}</span>
                            ) : (
                              <span style={{ color: 'var(--ara-text-light)' }}>Chưa hẹn</span>
                            )}
                            {plan.hasMultipleBatches && (
                              <div style={{ fontSize: '0.73rem', color: 'var(--ara-text-muted)', marginTop: '2px' }}>
                                (Theo lịch từng đợt)
                              </div>
                            )}
                          </td>

                          {/* Col 5: Materials */}
                          <td style={{ padding: '1rem 1.1rem' }}>
                            <span style={{ fontWeight: 600 }}>{plan.expectedItems?.length || 0}</span> loại vật tư
                          </td>

                          {/* Col 6: Created By */}
                          <td style={{ padding: '1rem 1.1rem', fontSize: '0.85rem' }}>
                            {plan.createdByAccountantId?.fullName || plan.createdByAccountantId?.username || 'Kế toán'}
                          </td>

                          {/* Col 7: Status */}
                          <td style={{ padding: '1rem 1.1rem' }}>
                            {renderPlanStatusBadge(plan)}
                          </td>

                          {/* Col 8: Actions */}
                          <td style={{ padding: '1rem 1.1rem', textAlign: 'right' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem' }}>
                              {plan.hasMultipleBatches ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn-ara-secondary"
                                    onClick={() => toggleExpandPlan(plan._id)}
                                    style={{
                                      fontSize: '0.8rem',
                                      padding: '0.4rem 0.65rem',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '0.35rem',
                                      background: isExpanded ? 'rgba(159, 131, 101, 0.12)' : undefined,
                                      borderColor: isExpanded ? 'var(--ara-gold)' : undefined,
                                      color: isExpanded ? 'var(--ara-gold)' : undefined,
                                      fontWeight: 600,
                                    }}
                                    title={isExpanded ? "Thu gọn các đợt" : "Mở rộng danh sách các đợt nhập"}
                                  >
                                    {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                                    {isExpanded ? 'Thu gọn đợt' : `Xem ${plan.totalBatches} đợt`}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-ara-secondary"
                                    onClick={() => handleOpenDetailModal(plan, family.versions)}
                                    style={{ fontSize: '0.8rem', padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                    title="Xem chi tiết toàn bộ kế hoạch"
                                  >
                                    <Eye size={14} /> Chi tiết
                                  </button>
                                </>
                              ) : (
                                <>
                                  {!isPlanReadOnly(plan) ? (
                                    <button
                                      type="button"
                                      /* Nút mở form đối soát & kiểm định kế hoạch nhập NPL */
                                      className={isPending ? "btn-ara-primary" : "btn-ara-secondary"}
                                      onClick={() => openVerifyModal(plan, plan.batches?.[0] || null)}
                                      style={{ fontSize: '0.8rem', padding: '0.4rem 0.75rem' }}
                                    >
                                      {isPending ? 'Nghiệm thu & Gửi Quản lý kho' : 'Xem & Cập nhật kiểm định'}
                                    </button>
                                  ) : (
                                    <span style={{
                                      fontSize: '0.74rem',
                                      color: '#6B7280',
                                      background: '#F3F4F6',
                                      border: '1px solid #E5E7EB',
                                      padding: '0.35rem 0.55rem',
                                      borderRadius: '4px',
                                      fontWeight: 600,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '0.3rem',
                                    }}>
                                      <Lock size={12} /> Chỉ xem
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    className="btn-ara-secondary"
                                    onClick={() => handleOpenDetailModal(plan, family.versions)}
                                    style={{ fontSize: '0.8rem', padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                    title="Xem chi tiết kế hoạch"
                                  >
                                    <Eye size={14} /> Chi tiết
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* SUB-ROW: BẢNG LỊCH SỬ CÁC PHIÊN BẢN CỦA GIA ĐÌNH KẾ HOẠCH NÀY */}
                        {family.hasMultipleVersions && isFamilyExpanded && (
                          <tr style={{ background: '#FAF8F5', borderBottom: '1px solid var(--ara-border)' }}>
                            <td colSpan={8} style={{ padding: '0.85rem 1.25rem 1.25rem' }}>
                              <div style={{
                                background: '#FFFFFF',
                                border: '1px solid var(--ara-border)',
                                borderRadius: 'var(--radius-sm)',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                                overflow: 'hidden',
                              }}>
                                <div style={{
                                  background: 'var(--ara-bg-surface)',
                                  padding: '0.7rem 1.1rem',
                                  borderBottom: '1px solid var(--ara-border)',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                }}>
                                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--ara-noir)', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                    <History size={16} color="var(--ara-gold)" />
                                    Lịch sử các phiên bản kế hoạch tiếp nhận: {family.baseCode} ({family.totalVersions} phiên bản)
                                  </div>
                                  <span style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)' }}>
                                    Nhấp "Chi tiết" để xem đầy đủ tiến độ & các đợt nghiệm thu của phiên bản đó
                                  </span>
                                </div>

                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', textAlign: 'left' }}>
                                  <thead>
                                    <tr style={{ borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', background: '#FAFAFA' }}>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '80px', textAlign: 'center' }}>Phiên bản</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '160px' }}>Mã kế hoạch</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '150px' }}>Hợp đồng liên kết</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Nội dung điều chỉnh / Ghi chú</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '120px' }}>Lịch trình</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '130px' }}>Quy mô</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '140px', textAlign: 'center' }}>Trạng thái kiểm định</th>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '110px', textAlign: 'right' }}>Thao tác</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {family.versions.map((v, vIdx) => {
                                      const isCurPrimary = String(v._id || v.id) === String(family.primaryPlan._id || family.primaryPlan.id);
                                      const vTotalQty = (v.expectedItems || []).reduce((s, it) => s + (Number(it.plannedQty) || 0), 0);
                                      const vUnit = formatUnitVi(v.expectedItems?.[0]?.unitSnapshot || v.expectedItems?.[0]?.rawMaterialId?.unit || 'METER');
                                      const vContractCode = typeof v.contractId === 'object' ? v.contractId?.contractCode : v.contractCode || '—';

                                      return (
                                        <tr
                                          key={v._id || vIdx}
                                          style={{
                                            borderBottom: '1px solid var(--ara-border-subtle)',
                                            background: isCurPrimary ? 'rgba(2, 132, 199, 0.04)' : 'transparent',
                                          }}
                                        >
                                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'center' }}>
                                            <span style={{
                                              fontSize: '0.74rem',
                                              padding: '2px 7px',
                                              borderRadius: '4px',
                                              fontWeight: 700,
                                              background: isCurPrimary ? '#0284C7' : '#E2E8F0',
                                              color: isCurPrimary ? '#FFFFFF' : '#475569',
                                            }}>
                                              v{v.versionNumber || 1}
                                            </span>
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem' }}>
                                            <strong style={{ fontFamily: 'monospace' }}>{v.planCode}</strong>
                                            {v.status === 'RESOLVED_SUPERSEDED' && (
                                              <div style={{ fontSize: '0.72rem', color: '#6B7280', fontStyle: 'italic' }}>
                                                (Đã được thay thế)
                                              </div>
                                            )}
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem', fontWeight: 600, color: 'var(--ara-gold)' }}>
                                            {vContractCode}
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem', color: v.amendmentReason ? 'var(--ara-noir)' : 'var(--ara-text-muted)' }}>
                                            {v.amendmentReason || v.notes || 'Khởi tạo theo hợp đồng gốc'}
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem' }}>
                                            {v.batches?.length || v.totalBatches || 1} đợt giao
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem', fontWeight: 700 }}>
                                            {vTotalQty.toLocaleString('vi-VN')} {formatUnitVi(vUnit)}
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'center' }}>
                                            {renderPlanStatusBadge(v)}
                                          </td>
                                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'right' }}>
                                            <button
                                              type="button"
                                              className="btn-ara-secondary"
                                              onClick={() => handleOpenDetailModal(v, family.versions)}
                                              style={{
                                                fontSize: '0.75rem',
                                                padding: '0.3rem 0.6rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.3rem',
                                              }}
                                              title="Xem chi tiết và các đợt nghiệm thu của phiên bản này"
                                            >
                                              <Eye size={13} /> Chi tiết
                                            </button>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}

                        {/* EXPANDED SUB-ROW: Batches of Multi-Batch Plan */}
                        {plan.hasMultipleBatches && isExpanded && (
                          <tr style={{ background: 'rgba(159, 131, 101, 0.03)', borderBottom: '1px solid var(--ara-border)' }}>
                            <td colSpan={8} style={{ padding: '0.75rem 1.25rem 1.25rem' }}>
                              <div style={{
                                background: '#FFFFFF',
                                border: '1px solid var(--ara-border)',
                                borderRadius: 'var(--radius-sm)',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                                overflow: 'hidden',
                              }}>
                                <div style={{
                                  background: 'var(--ara-bg-surface)',
                                  padding: '0.65rem 1rem',
                                  borderBottom: '1px solid var(--ara-border)',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                }}>
                                  <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--ara-noir)', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                    <Layers size={15} color="var(--ara-gold)" />
                                    Các đợt giao hàng & nghiệm thu ({plan.batches?.length || 0} đợt) của kế hoạch {plan.planCode}
                                  </div>
                                  <span style={{ fontSize: '0.78rem', color: 'var(--ara-text-muted)' }}>
                                    Kiểm định chất lượng từng đợt hàng thực nhận tại cửa kho
                                  </span>
                                </div>

                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
                                  <thead>
                                    <tr style={{ borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.76rem', textTransform: 'uppercase', background: '#FAFAFA' }}>
                                      <th style={{ padding: '0.65rem 0.9rem', width: '90px' }}>Đợt giao</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Tiêu đề / Tỷ lệ</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Ngày hẹn giao</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Vật tư của đợt</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Trạng thái kiểm định</th>
                                      <th style={{ padding: '0.65rem 0.9rem' }}>Kết quả / Ghi chú</th>
                                      <th style={{ padding: '0.65rem 0.9rem', textAlign: 'right' }}>Thao tác đợt</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {plan.batches && plan.batches.length > 0 ? (
                                      plan.batches.map((batch, bIdx) => {
                                        const bPending = batch.status === 'SCHEDULED' || batch.status === 'IN_INSPECTION';
                                        const bItems = batch.expectedItems || [];

                                        return (
                                          <tr key={batch._id || bIdx} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                                            <td style={{ padding: '0.75rem 0.9rem', fontWeight: 700, color: 'var(--ara-gold)' }}>
                                              Đợt {batch.batchNumber || (bIdx + 1)}
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem' }}>
                                              <div style={{ fontWeight: 600 }}>{batch.batchTitle || `Đợt giao ${batch.batchNumber || (bIdx + 1)}`}</div>
                                              <span style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                                                Khối lượng: <strong>{batch.batchPercentage || 0}%</strong>
                                              </span>
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem' }}>
                                              {batch.scheduledDeliveryDate ? (
                                                new Date(batch.scheduledDeliveryDate).toLocaleDateString('vi-VN')
                                              ) : (
                                                <span style={{ color: 'var(--ara-text-light)' }}>Theo kế hoạch</span>
                                              )}
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem' }}>
                                              <div style={{ fontWeight: 600 }}>{bItems.length} loại vật tư</div>
                                              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '3px' }}>
                                                {bItems.map((it, itIdx) => {
                                                  const rolls = extractInboundLineRolls(it);
                                                  const unitLbl = formatUnitVi(it.rawMaterialId?.unit);
                                                  return (
                                                    <div key={itIdx} style={{ fontSize: '0.73rem', color: 'var(--ara-text-muted)' }}>
                                                      <strong>{it.rawMaterialId?.materialName || 'Vật tư'}</strong>: {it.plannedQty || 0} {unitLbl}
                                                      {rolls.length > 0 && (
                                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '2px' }}>
                                                          {rolls.map((r, rIdx) => (
                                                            <span key={`${r.code}-${rIdx}`} style={{ fontSize: '0.7rem', padding: '1px 5px', borderRadius: '4px', background: '#f5efe6', border: '1px solid #e2d5c3', color: '#473d33', fontFamily: 'ui-monospace, Consolas, monospace' }}>
                                                              {r.code}: <strong>{r.qty} {unitLbl}</strong>
                                                            </span>
                                                          ))}
                                                        </div>
                                                      )}
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem' }}>
                                              {renderBatchStatusBadge(batch.status)}
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem', fontSize: '0.8rem', color: 'var(--ara-text-muted)', maxWidth: '240px' }}>
                                              {batch.technicianVerification?.isMatchedWithPlan === false ? (
                                                <span style={{ color: '#DC2626' }}>
                                                  Sai lệch: {batch.technicianVerification.deviationSummary || 'Có lỗi/thiếu'}
                                                </span>
                                              ) : batch.technicianVerification?.isMatchedWithPlan === true ? (
                                                <span style={{ color: '#059669' }}>
                                                  Khớp 100% {batch.technicianVerification.verifiedAt ? `(${new Date(batch.technicianVerification.verifiedAt).toLocaleDateString('vi-VN')})` : ''}
                                                </span>
                                              ) : (
                                                batch.deliveryNote || '—'
                                              )}
                                            </td>
                                            <td style={{ padding: '0.75rem 0.9rem', textAlign: 'right' }}>
                                              {!isPlanReadOnly(plan) ? (
                                                <button
                                                  type="button"
                                                  className={bPending ? "btn-ara-primary" : "btn-ara-secondary"}
                                                  onClick={() => openVerifyModal(plan, batch)}
                                                  style={{
                                                    fontSize: '0.78rem',
                                                    padding: '0.35rem 0.7rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '0.35rem',
                                                    whiteSpace: 'nowrap',
                                                    flexShrink: 0,
                                                    minWidth: '148px',
                                                  }}
                                                >
                                                  <ClipboardCheck size={13} style={{ flexShrink: 0 }} />
                                                  {bPending ? `Nghiệm thu Đợt ${batch.batchNumber}` : `Cập nhật Đợt ${batch.batchNumber}`}
                                                </button>
                                              ) : (
                                                <button
                                                  type="button"
                                                  className="btn-ara-secondary"
                                                  onClick={() => setSelectedPlanForDetail(plan)}
                                                  style={{
                                                    fontSize: '0.75rem',
                                                    padding: '0.3rem 0.6rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '0.25rem',
                                                    color: '#6B7280',
                                                  }}
                                                  title="Hợp đồng/Kế hoạch đã thay thế hoặc hủy - Chỉ xem chi tiết"
                                                >
                                                  <Eye size={13} /> Chi tiết đợt
                                                </button>
                                              )}
                                            </td>
                                          </tr>
                                        );
                                      })
                                    ) : (
                                      <tr>
                                        <td colSpan={7} style={{ textAlign: 'center', padding: '1.25rem', color: 'var(--ara-text-muted)' }}>
                                          Không có thông tin đợt chi tiết
                                        </td>
                                      </tr>
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* TAB 2: Submitted Inbound Requests (MaterialTickets) */
        <div style={{ background: '#FFFFFF', borderRadius: 'var(--radius-md)', border: '1px solid var(--ara-border)', overflow: 'hidden', boxShadow: 'var(--ara-shadow-sm)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="table-ara" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '0.85rem 1rem', width: '130px', whiteSpace: 'nowrap' }}>Mã Phiếu</th>
                  <th style={{ padding: '0.85rem 1rem', width: '150px', whiteSpace: 'nowrap' }}>Nguồn / Kế Hoạch</th>
                  <th style={{ padding: '0.85rem 1rem', width: '210px' }}>Nhà Cung Cấp</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Nguyên Phụ Liệu &amp; Mã Lô</th>
                  <th style={{ padding: '0.85rem 1rem', width: '110px', whiteSpace: 'nowrap' }}>Ngày Lập</th>
                  <th style={{ padding: '0.85rem 1rem', width: '235px', whiteSpace: 'nowrap' }}>Trạng Thái</th>
                  <th style={{ padding: '0.85rem 1rem', width: '105px', textAlign: 'right', whiteSpace: 'nowrap' }}>Thao Tác</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                      <RefreshCw size={24} className="spinning" style={{ margin: '0 auto 0.5rem' }} />
                      <div>Đang tải danh sách yêu cầu...</div>
                    </td>
                  </tr>
                ) : requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '3rem', color: 'var(--ara-text-muted)' }}>
                      <Truck size={32} style={{ margin: '0 auto 0.5rem', opacity: 0.5 }} />
                      <div>Chưa có phiếu yêu cầu nhập kho nguyên phụ liệu nào</div>
                    </td>
                  </tr>
                ) : (
                  requests.map((ticket) => {
                    const ticketLines = ticket.receiptLines?.length ? ticket.receiptLines : (ticket.requestLines || []);
                    const lotCodes = ticketLines.map((l) => l.lotCode).filter(Boolean);
                    const effectiveStatus = ticket.requestStatus || ticket.status;
                    return (
                      <tr key={ticket._id} style={{ borderBottom: '1px solid var(--ara-border-subtle)', verticalAlign: 'middle' }}>
                        <td style={{ padding: '0.9rem 1rem', fontWeight: 700, color: 'var(--ara-noir)', whiteSpace: 'nowrap' }}>
                          <span style={{ fontFamily: 'monospace', fontSize: '0.92rem', color: 'var(--ara-gold)' }}>
                            {ticket.ticketCode}
                          </span>
                        </td>
                        <td style={{ padding: '0.9rem 1rem', whiteSpace: 'nowrap' }}>
                          {ticket.inboundPlanId?.planCode ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--ara-noir)' }}>{ticket.inboundPlanId.planCode}</span>
                              {ticket.deliveryBatchId && (
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  fontSize: '0.7rem',
                                  background: 'rgba(159, 131, 101, 0.15)',
                                  color: 'var(--ara-gold)',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontWeight: 700,
                                  whiteSpace: 'nowrap',
                                }}>
                                  Theo đợt
                                </span>
                              )}
                            </div>
                          ) : (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '2px 8px',
                              borderRadius: '5px',
                              fontSize: '0.75rem',
                              fontWeight: 600,
                              background:
                                ticket.ticketType === 'INBOUND_FROM_REMNANT'
                                  ? '#FFF7ED'
                                  : ticket.receiptSource === 'DIRECT'
                                    ? '#F3F4F6'
                                    : '#FAF5FF',
                              color:
                                ticket.ticketType === 'INBOUND_FROM_REMNANT'
                                  ? '#C2410C'
                                  : ticket.receiptSource === 'DIRECT'
                                    ? '#475569'
                                    : '#6B21A8',
                              border: `1px solid ${ticket.ticketType === 'INBOUND_FROM_REMNANT'
                                  ? '#FED7AA'
                                  : ticket.receiptSource === 'DIRECT'
                                    ? '#E2E8F0'
                                    : '#E9D5FF'
                                }`,
                              whiteSpace: 'nowrap',
                            }}>
                              {ticket.ticketType === 'INBOUND_FROM_REMNANT'
                                ? 'Nhập lại vải thừa'
                                : ticket.ticketType === 'INBOUND_REQUEST'
                                  ? 'Từ Quản lý Lô'
                                  : ticket.receiptSource === 'DIRECT'
                                    ? 'Ngoài hợp đồng'
                                    : 'Tạo trực tiếp'}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '0.9rem 1rem' }}>
                          <div style={{ fontWeight: 600, color: 'var(--ara-noir)', lineHeight: 1.35 }}>
                            {ticket.supplierId?.supplierName || ticket.purchaseSourceName || '—'}
                          </div>
                        </td>
                        <td style={{ padding: '0.9rem 1rem' }}>
                          <div style={{ fontSize: '0.86rem', color: 'var(--ara-noir)' }}>
                            <span style={{ fontWeight: 700 }}>{ticketLines.length}</span> loại nguyên phụ liệu
                          </div>
                          {lotCodes.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                              {lotCodes.slice(0, 3).map((code) => (
                                <span
                                  key={code}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    fontFamily: 'monospace',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                    background: '#EFF6FF',
                                    color: '#1D4ED8',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid #BFDBFE',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {code}
                                </span>
                              ))}
                              {lotCodes.length > 3 && (
                                <span style={{ fontSize: '0.72rem', color: '#6B7280', alignSelf: 'center' }}>+{lotCodes.length - 3} lô</span>
                              )}
                            </div>
                          )}
                          {ticketLines.some((l) => extractInboundLineRolls(l).length > 0) && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                              {ticketLines.flatMap((l, lIdx) => {
                                const unitLbl = formatUnitVi(l.rawMaterialId?.unit);
                                return extractInboundLineRolls(l).map((r, rIdx) => (
                                  <span
                                    key={`${lIdx}-${r.code}-${rIdx}`}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '3px',
                                      fontSize: '0.72rem',
                                      padding: '2px 6px',
                                      borderRadius: '4px',
                                      background: '#f5efe6',
                                      border: '1px solid #e2d5c3',
                                      color: '#473d33',
                                      fontFamily: 'ui-monospace, Consolas, monospace',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {r.code}: <strong>{r.qty} {unitLbl}</strong>{r.locationCode ? ` · ${r.locationCode}` : ''}
                                  </span>
                                ));
                              })}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '0.9rem 1rem', whiteSpace: 'nowrap', color: 'var(--ara-text-muted)', fontSize: '0.84rem' }}>
                          {ticket.createdAt ? new Date(ticket.createdAt).toLocaleDateString('vi-VN') : '—'}
                        </td>
                        <td style={{ padding: '0.9rem 1rem' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '5px' }}>
                            {(effectiveStatus === 'READY_TO_CONFIRM' || effectiveStatus === 'WAITING_RECEIPT') && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.26rem 0.65rem', borderRadius: '6px', background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', fontSize: '0.76rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                Chờ Quản lý kho duyệt &amp; xếp kệ
                              </span>
                            )}
                            {effectiveStatus === 'PARTIALLY_RECEIVED' && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.26rem 0.65rem', borderRadius: '6px', background: '#DBEAFE', color: '#1E40AF', border: '1px solid #BFDBFE', fontSize: '0.76rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                Đang nhận một phần
                              </span>
                            )}
                            {effectiveStatus === 'COMPLETED' && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.26rem 0.65rem', borderRadius: '6px', background: '#D1FAE5', color: '#065F46', border: '1px solid #A7F3D0', fontSize: '0.76rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                Đã nhập kho thành công
                              </span>
                            )}
                            {effectiveStatus === 'CANCELLED' && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.26rem 0.65rem', borderRadius: '6px', background: '#F3F4F6', color: '#6B7280', border: '1px solid #E5E7EB', fontSize: '0.76rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                Đã hủy
                              </span>
                            )}
                            {ticket.receiptSource === 'DIRECT' && ticket.directPaymentStatus && (
                              <>
                                {ticket.directPaymentStatus === 'PENDING_ACCOUNTANT' && (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.22rem 0.6rem', borderRadius: '6px', background: '#EFF6FF', color: '#1D4ED8', fontSize: '0.73rem', fontWeight: 700, border: '1px solid #BFDBFE', whiteSpace: 'nowrap' }}>
                                    Chờ Kế toán chi tiền
                                  </span>
                                )}
                                {ticket.directPaymentStatus === 'PAID' && (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.22rem 0.6rem', borderRadius: '6px', background: '#ECFDF5', color: '#047857', fontSize: '0.73rem', fontWeight: 700, border: '1px solid #A7F3D0', whiteSpace: 'nowrap' }}>
                                    Đã chi tiền{ticket.paymentVoucherCode ? ` · ${ticket.paymentVoucherCode}` : ''}
                                  </span>
                                )}
                                {ticket.directPaymentStatus === 'REJECTED' && (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0.22rem 0.6rem', borderRadius: '6px', background: '#FEF2F2', color: '#B91C1C', fontSize: '0.73rem', fontWeight: 700, border: '1px solid #FECACA', whiteSpace: 'nowrap' }}>
                                    Kế toán từ chối chi
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        <td style={{ padding: '0.9rem 1rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => setSelectedTicketForDetail(ticket)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '0.38rem 0.78rem',
                              borderRadius: '6px',
                              border: '1px solid var(--ara-border)',
                              background: '#FFFFFF',
                              color: 'var(--ara-noir)',
                              fontSize: '0.8rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Eye size={14} /> Chi tiết
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: VIEW MATERIAL INBOUND TICKET DETAILS & LOTS */}
      {selectedTicketForDetail && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '1rem',
          }}
          onClick={() => setSelectedTicketForDetail(null)}
        >
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: 'var(--radius-md)',
              width: '100%',
              maxWidth: '860px',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: 'var(--ara-shadow-lg)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{
              padding: '1.1rem 1.4rem',
              borderBottom: '1px solid var(--ara-border)',
              background: 'var(--ara-bg-surface)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}>
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--ara-gold)' }}>
                  CHI TIẾT PHIẾU YÊU CẦU NHẬP KHO NGUYÊN PHỤ LIỆU &amp; MÃ LÔ
                </div>
                <h3 style={{ margin: '2px 0 0', fontFamily: 'monospace' }}>{selectedTicketForDetail.ticketCode}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicketForDetail(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.25rem 1.4rem', overflowY: 'auto', flex: 1 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', padding: '0.85rem', background: 'var(--ara-bg-surface)', borderRadius: '8px', marginBottom: '1rem', fontSize: '0.86rem' }}>
                <div><strong>Nhà cung cấp:</strong> {selectedTicketForDetail.supplierId?.supplierName || selectedTicketForDetail.purchaseSourceName || '—'}</div>
                <div><strong>Nguồn / Kế hoạch:</strong> {selectedTicketForDetail.inboundPlanId?.planCode || (selectedTicketForDetail.receiptSource === 'DIRECT' ? 'Nhập ngoài hợp đồng' : 'Không theo kế hoạch')}</div>
                <div><strong>Ngày lập:</strong> {selectedTicketForDetail.createdAt ? new Date(selectedTicketForDetail.createdAt).toLocaleString('vi-VN') : '—'}</div>
                <div><strong>Trạng thái kho:</strong> {formatStatusVi(selectedTicketForDetail.requestStatus || selectedTicketForDetail.status)}</div>
                {selectedTicketForDetail.supplierDeliveryCode && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <strong>Vận đơn / Phiếu giao NCC:</strong>{' '}
                    <span style={{ fontFamily: 'monospace' }}>{selectedTicketForDetail.supplierDeliveryCode}</span>
                  </div>
                )}
              </div>

              <div style={{ border: '1px solid var(--ara-border)', borderRadius: '8px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', textAlign: 'left' }}>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Nguyên phụ liệu</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Mã Lô &amp; Chuỗi QR</th>
                      <th style={{ padding: '0.65rem 0.8rem', textAlign: 'right', whiteSpace: 'nowrap' }}>Số lượng</th>
                      <th style={{ padding: '0.65rem 0.8rem', textAlign: 'right', whiteSpace: 'nowrap' }}>Đơn giá &amp; Thành tiền</th>
                      {selectedTicketForDetail.receiptSource !== 'DIRECT' && (
                        <th style={{ padding: '0.65rem 0.8rem', textAlign: 'right', whiteSpace: 'nowrap' }}>Số lượng lỗi</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedTicketForDetail.receiptLines?.length ? selectedTicketForDetail.receiptLines : (selectedTicketForDetail.requestLines || [])).map((line, idx) => {
                      const rolls = Array.isArray(line.rolls) ? line.rolls : [];
                      const hasRollPrice = rolls.length > 0 && rolls.some((r) => Number(r.rollPrice) > 0);
                      const qtyVal = Number(line.acceptedQty ?? line.requestedQty ?? 0);
                      const unitCostVal = Number(line.unitCost || 0);
                      const lineTotal = hasRollPrice
                        ? Math.round(rolls.reduce((s, r) => s + Number(r.rollPrice || 0), 0))
                        : unitCostVal > 0
                          ? Math.round(qtyVal * unitCostVal)
                          : 0;
                      const firstRollPrice = hasRollPrice ? Number(rolls.find((r) => Number(r.rollPrice) > 0)?.rollPrice || 0) : 0;
                      return (
                        <tr key={line.clientLineId || idx} style={{ borderTop: '1px solid var(--ara-border-subtle)' }}>
                          <td style={{ padding: '0.65rem 0.8rem' }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
                              <MaterialImageThumb material={line.rawMaterialId} size={36} />
                              <div>
                                <div style={{ fontWeight: 600 }}>{line.rawMaterialId?.materialName || 'Nguyên phụ liệu'}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                                  {line.rawMaterialId?.materialCode || ''} {line.rawMaterialId?.color ? `· ${translateColorVi(line.rawMaterialId.color)}` : ''}
                                </div>
                              </div>
                            </div>
                            {extractInboundLineRolls(line).length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                                {extractInboundLineRolls(line).map((r, rIdx) => (
                                  <span key={`${r.code}-${rIdx}`} style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: '#f5efe6', border: '1px solid #e2d5c3', color: '#473d33', fontFamily: 'ui-monospace, Consolas, monospace' }}>
                                    {r.code}: <strong>{r.qty} {formatUnitVi(line.rawMaterialId?.unit)}</strong>{r.locationCode ? ` · ${r.locationCode}` : ''}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '0.65rem 0.8rem' }}>
                            {line.lotCode ? (
                              <div>
                                <span style={{
                                  fontFamily: 'monospace',
                                  fontWeight: 700,
                                  fontSize: '0.76rem',
                                  background: '#EFF6FF',
                                  color: '#1D4ED8',
                                  padding: '2px 7px',
                                  borderRadius: '4px',
                                  border: '1px solid #BFDBFE',
                                }}>
                                  {line.lotCode}
                                </span>
                                {line.qrValue && (
                                  <div style={{ fontFamily: 'monospace', fontSize: '0.72rem', color: '#4B5563', marginTop: '3px' }}>
                                    Mã QR: {line.qrValue}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span style={{ color: 'var(--ara-text-muted)', fontSize: '0.78rem' }}>Chưa gán mã lô</span>
                            )}
                          </td>
                          <td style={{ padding: '0.65rem 0.8rem', textAlign: 'right', fontWeight: 700, color: '#047857', whiteSpace: 'nowrap' }}>
                            {line.acceptedQty ?? line.requestedQty ?? 0} {formatUnitVi(line.rawMaterialId?.unit)}
                          </td>
                          <td style={{ padding: '0.65rem 0.8rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {lineTotal > 0 ? (
                              <div>
                                <div style={{ fontWeight: 700, color: '#047857' }}>
                                  {lineTotal.toLocaleString('vi-VN')} ₫
                                </div>
                                <div style={{ fontSize: '0.73rem', color: 'var(--ara-text-muted)', marginTop: '2px' }}>
                                  {hasRollPrice
                                    ? `${firstRollPrice.toLocaleString('vi-VN')} ₫/cuộn × ${rolls.length} cuộn`
                                    : `${Math.round(unitCostVal).toLocaleString('vi-VN')} ₫/${formatUnitVi(line.rawMaterialId?.unit)}`}
                                </div>
                              </div>
                            ) : (
                              <span style={{ color: 'var(--ara-text-muted)' }}>—</span>
                            )}
                          </td>
                          {selectedTicketForDetail.receiptSource !== 'DIRECT' && (
                            <td style={{ padding: '0.65rem 0.8rem', textAlign: 'right', fontWeight: 600, color: (line.rejectedQty || 0) > 0 ? '#B91C1C' : 'var(--ara-text-muted)' }}>
                              {line.rejectedQty || 0}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(selectedTicketForDetail.receiptNote || selectedTicketForDetail.requestNote) && (
                <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'var(--ara-bg-surface)', borderRadius: '8px', fontSize: '0.84rem' }}>
                  <strong>Ghi chú:</strong> {selectedTicketForDetail.receiptNote || selectedTicketForDetail.requestNote}
                </div>
              )}

              {/* Thông tin thanh toán ngoài hợp đồng & Ảnh hóa đơn / Ảnh phiếu chi từ Kế toán */}
              {selectedTicketForDetail.receiptSource === 'DIRECT' && (
                <div style={{ marginTop: '1rem', padding: '0.9rem', background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '8px', fontSize: '0.84rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '0.6rem' }}>
                    <div style={{ fontWeight: 700, color: '#0F172A' }}>
                      Thanh toán ngoài hợp đồng:{' '}
                      <span style={{ color: '#047857' }}>
                        {Math.round(Number(selectedTicketForDetail.totalDirectAmount || 0)).toLocaleString('vi-VN')} ₫
                      </span>
                    </div>
                    <div>
                      {selectedTicketForDetail.directPaymentStatus === 'PENDING_ACCOUNTANT' && (
                        <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#EFF6FF', color: '#1D4ED8', fontSize: '0.76rem', fontWeight: 700 }}>
                          Chờ Kế toán lập phiếu chi
                        </span>
                      )}
                      {selectedTicketForDetail.directPaymentStatus === 'PAID' && (
                        <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#ECFDF5', color: '#047857', fontSize: '0.76rem', fontWeight: 700 }}>
                          Đã chi tiền · {selectedTicketForDetail.paymentVoucherCode || 'Phiếu chi'}
                        </span>
                      )}
                      {selectedTicketForDetail.directPaymentStatus === 'REJECTED' && (
                        <span style={{ padding: '0.2rem 0.55rem', borderRadius: '4px', background: '#FEF2F2', color: '#B91C1C', fontSize: '0.76rem', fontWeight: 700 }}>
                          Kế toán từ chối chi
                        </span>
                      )}
                    </div>
                  </div>

                  {selectedTicketForDetail.paymentRejectedReason && (
                    <div style={{ padding: '0.5rem 0.7rem', borderRadius: '6px', background: '#FEF2F2', color: '#B91C1C', marginBottom: '0.6rem' }}>
                      <strong>Lý do từ chối:</strong> {selectedTicketForDetail.paymentRejectedReason}
                    </div>
                  )}

                  {selectedTicketForDetail.paymentNote && (
                    <div style={{ marginBottom: '0.6rem', color: '#334155' }}>
                      <strong>Ghi chú Kế toán:</strong> {selectedTicketForDetail.paymentNote}
                      {selectedTicketForDetail.paymentTransactionReference ? ` (Mã GD: ${selectedTicketForDetail.paymentTransactionReference})` : ''}
                    </div>
                  )}

                  {Array.isArray(selectedTicketForDetail.invoiceImages) && selectedTicketForDetail.invoiceImages.length > 0 && (
                    <div style={{ marginBottom: '0.75rem' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#475569', marginBottom: '6px' }}>
                        Ảnh hóa đơn mua hàng ({selectedTicketForDetail.invoiceImages.length}):
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {selectedTicketForDetail.invoiceImages.map((img, i) => (
                          <img
                            key={`${img.url}-${i}`}
                            src={img.url}
                            alt={img.fileName || `Hóa đơn ${i + 1}`}
                            onClick={() => setDetailLightboxUrl(img.url)}
                            style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #CBD5E1', cursor: 'pointer' }}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {Array.isArray(selectedTicketForDetail.paymentProofImages) && selectedTicketForDetail.paymentProofImages.length > 0 && (
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#047857', marginBottom: '6px' }}>
                        Ảnh chứng từ phiếu chi từ Kế toán ({selectedTicketForDetail.paymentProofImages.length}):
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {selectedTicketForDetail.paymentProofImages.map((img, i) => (
                          <img
                            key={`${img.url}-${i}`}
                            src={img.url}
                            alt={img.fileName || `Phiếu chi ${i + 1}`}
                            onClick={() => setDetailLightboxUrl(img.url)}
                            style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '6px', border: '2px solid #10B981', cursor: 'pointer' }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: VIEW FULL PLAN DETAILS & ALL DELIVERY BATCHES                    */}
      {/* ========================================================================= */}
      {selectedPlanForDetail && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9998,
          padding: '1rem',
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '100%',
            maxWidth: '1020px',
            maxHeight: '92vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: 'var(--ara-shadow-lg)',
            overflow: 'hidden',
          }}>
            {/* Header */}
            <div style={{
              padding: '1.25rem 1.5rem',
              borderBottom: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'var(--ara-bg-surface)',
            }}>
              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ara-gold)', fontWeight: 700, textTransform: 'uppercase' }}>
                  Chi Tiết Kế Hoạch Nhập Nguyên Phụ Liệu
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.2rem' }}>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 700, color: 'var(--ara-noir)', margin: 0 }}>
                    {selectedPlanForDetail.planCode}
                  </h2>
                  {renderPlanStatusBadge(selectedPlanForDetail)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlanForDetail(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1 }}>
              {/* Banner if Read-Only Plan or Contract */}
              {isPlanReadOnly(selectedPlanForDetail) && (
                <div style={{
                  background: '#FFFBEB',
                  border: '1px solid #FCD34D',
                  borderRadius: '6px',
                  padding: '0.8rem 1.1rem',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  color: '#92400E',
                  fontSize: '0.86rem',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}>
                  <Lock size={19} color="#D97706" style={{ flexShrink: 0 }} />
                  <div>
                    <strong>{getReadOnlyReason(selectedPlanForDetail)}:</strong> Kế hoạch và hợp đồng này đã kết thúc, đã được thay thế bởi phiên bản mới hoặc đã hủy. Kỹ thuật viên chỉ có quyền xem dữ liệu lưu trữ để đối soát lịch sử, không thể thực hiện nghiệm thu hay chỉnh sửa.
                  </div>
                </div>
              )}

              {/* Version Navigation Selector & Versions History in Modal */}
              {Array.isArray(planVersionsForDetail) && planVersionsForDetail.length > 1 && (
                <div style={{
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: '6px',
                  padding: '10px 14px',
                  marginBottom: '1.25rem',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#334155' }}>
                        Phiên bản kế hoạch:
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {planVersionsForDetail.map((pv) => {
                          const isCur = String(pv._id || pv.id) === String(selectedPlanForDetail._id || selectedPlanForDetail.id);
                          const isSuperseded = pv.status === 'RESOLVED_SUPERSEDED' || ['SUPERSEDED', 'CANCELLED'].includes(pv.contractId?.status);
                          return (
                            <button
                              key={pv._id || pv.id}
                              type="button"
                              onClick={() => handleSwitchDetailVersion(pv)}
                              style={{
                                padding: '4px 11px',
                                borderRadius: '4px',
                                fontSize: '0.8rem',
                                fontWeight: 700,
                                border: isCur ? '1px solid #0284C7' : '1px solid #CBD5E1',
                                background: isCur ? '#0284C7' : '#FFFFFF',
                                color: isCur ? '#FFFFFF' : isSuperseded ? '#64748B' : '#0F172A',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                boxShadow: isCur ? '0 1px 3px rgba(2,132,199,0.3)' : 'none',
                              }}
                            >
                              v{pv.versionNumber || 1}
                              {isCur && <span style={{ fontSize: '0.7rem', opacity: 0.9 }}>(Đang xem)</span>}
                              {!isCur && isSuperseded && <span style={{ fontSize: '0.68rem', color: '#94A3B8' }}>(Đã thay thế)</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <span style={{ fontSize: '0.78rem', color: '#64748B' }}>
                      Tổng {planVersionsForDetail.length} phiên bản trong chuỗi kế hoạch
                    </span>
                  </div>

                  {/* Bảng tóm tắt các phiên bản */}
                  <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: '4px', background: '#FFFFFF' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ background: '#F1F5F9', borderBottom: '1px solid #E2E8F0', color: '#475569', textTransform: 'uppercase' }}>
                          <th style={{ padding: '6px 10px', width: '60px', textAlign: 'center' }}>Bản</th>
                          <th style={{ padding: '6px 10px', width: '150px' }}>Mã kế hoạch</th>
                          <th style={{ padding: '6px 10px', width: '140px' }}>Hợp đồng</th>
                          <th style={{ padding: '6px 10px' }}>Nội dung điều chỉnh / Ghi chú</th>
                          <th style={{ padding: '6px 10px', width: '90px' }}>Số đợt</th>
                          <th style={{ padding: '6px 10px', width: '130px', textAlign: 'center' }}>Trạng thái kiểm định</th>
                          <th style={{ padding: '6px 10px', width: '90px', textAlign: 'right' }}>Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {planVersionsForDetail.map((pv) => {
                          const isCur = String(pv._id || pv.id) === String(selectedPlanForDetail._id || selectedPlanForDetail.id);
                          const pvContractCode = typeof pv.contractId === 'object' ? pv.contractId?.contractCode : pv.contractCode || '—';
                          return (
                            <tr
                              key={pv._id || pv.id}
                              style={{
                                borderBottom: '1px solid #F1F5F9',
                                background: isCur ? 'rgba(2, 132, 199, 0.05)' : 'transparent',
                              }}
                            >
                              <td style={{ padding: '6px 10px', textAlign: 'center' }}>
                                <span style={{
                                  fontSize: '0.72rem',
                                  padding: '1px 6px',
                                  borderRadius: '3px',
                                  fontWeight: 700,
                                  background: isCur ? '#0284C7' : '#E2E8F0',
                                  color: isCur ? '#FFFFFF' : '#475569',
                                }}>
                                  v{pv.versionNumber || 1}
                                </span>
                              </td>
                              <td style={{ padding: '6px 10px', fontFamily: 'monospace', fontWeight: 600 }}>
                                {pv.planCode}
                              </td>
                              <td style={{ padding: '6px 10px', color: 'var(--ara-gold)', fontWeight: 600 }}>
                                {pvContractCode}
                              </td>
                              <td style={{ padding: '6px 10px', color: '#64748B' }}>
                                {pv.amendmentReason || pv.deliveryNote || 'Khởi tạo theo hợp đồng gốc'}
                              </td>
                              <td style={{ padding: '6px 10px' }}>
                                {pv.batches?.length || pv.totalBatches || 1} đợt
                              </td>
                              <td style={{ padding: '6px 10px', textAlign: 'center' }}>
                                {renderPlanStatusBadge(pv)}
                              </td>
                              <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                                {isCur ? (
                                  <span style={{ fontSize: '0.74rem', color: '#0284C7', fontWeight: 700 }}>Đang xem</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleSwitchDetailVersion(pv)}
                                    style={{
                                      fontSize: '0.72rem',
                                      padding: '2px 8px',
                                      borderRadius: '3px',
                                      border: '1px solid #CBD5E1',
                                      background: '#FFFFFF',
                                      color: '#334155',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    Xem bản này
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Meta Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '1rem',
                background: 'var(--ara-bg-surface)',
                padding: '1.1rem',
                borderRadius: 'var(--radius-sm)',
                marginBottom: '1.5rem',
                fontSize: '0.88rem',
              }}>
                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Nhà cung cấp</span>
                  <strong style={{ color: 'var(--ara-noir)' }}>{selectedPlanForDetail.supplierId?.supplierName || '—'}</strong>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                    Mã: {selectedPlanForDetail.supplierId?.supplierCode} {selectedPlanForDetail.supplierId?.phone ? `· Số điện thoại: ${selectedPlanForDetail.supplierId.phone}` : ''}
                  </div>
                </div>

                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Hợp đồng kinh tế</span>
                  <strong style={{ color: 'var(--ara-gold)' }}>{selectedPlanForDetail.contractId?.contractCode || '—'}</strong>
                  {selectedPlanForDetail.contractId?.title && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                      {selectedPlanForDetail.contractId.title}
                    </div>
                  )}
                </div>

                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Ngày hẹn giao kế hoạch</span>
                  <strong>
                    {selectedPlanForDetail.scheduledDeliveryDate
                      ? new Date(selectedPlanForDetail.scheduledDeliveryDate).toLocaleDateString('vi-VN')
                      : 'Chưa có ngày hẹn'}
                  </strong>
                </div>

                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Phân kỳ đợt giao</span>
                  <strong style={{ color: 'var(--ara-gold)' }}>
                    {selectedPlanForDetail.batches?.length || 1} đợt giao hàng
                  </strong>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)' }}>
                    Đã nghiệm thu: {selectedPlanForDetail.completedBatchesCount || 0}/{selectedPlanForDetail.batches?.length || 1} đợt
                  </div>
                </div>

                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Kế toán phụ trách</span>
                  <strong>{selectedPlanForDetail.createdByAccountantId?.fullName || selectedPlanForDetail.createdByAccountantId?.username || 'Kế toán'}</strong>
                </div>

                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Ghi chú giao hàng</span>
                  <div style={{ fontSize: '0.84rem' }}>{selectedPlanForDetail.deliveryNote || 'Không có ghi chú'}</div>
                </div>
              </div>

              {/* SECTION: Delivery Batches (Phân rã theo đợt) */}
              <div style={{ marginBottom: '1.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: 'var(--ara-noir)', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Layers size={18} color="var(--ara-gold)" />
                    Danh Sách Các Đợt Giao Hàng & Nghiệm Thu ({selectedPlanForDetail.batches?.length || 1} đợt)
                  </h3>
                  <span style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)' }}>
                    Kiểm định chi tiết theo từng đợt bên dưới
                  </span>
                </div>

                {Array.isArray(selectedPlanForDetail.batches) && selectedPlanForDetail.batches.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {selectedPlanForDetail.batches.map((batch, idx) => {
                      const bPending = batch.status === 'SCHEDULED' || batch.status === 'IN_INSPECTION';
                      const bItems = batch.expectedItems || [];

                      return (
                        <div
                          key={batch._id || idx}
                          style={{
                            border: '1px solid var(--ara-border)',
                            borderRadius: 'var(--radius-sm)',
                            overflow: 'hidden',
                            boxShadow: 'var(--ara-shadow-sm)',
                          }}
                        >
                          {/* Batch Card Header */}
                          <div style={{
                            background: '#F9FAFB',
                            padding: '0.85rem 1.1rem',
                            borderBottom: '1px solid var(--ara-border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                          }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                              <span style={{
                                background: 'var(--ara-gold)',
                                color: '#FFFFFF',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.6rem',
                                borderRadius: '4px',
                              }}>
                                Đợt {batch.batchNumber || (idx + 1)}
                              </span>
                              <span style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--ara-noir)' }}>
                                {batch.batchTitle || `Đợt giao hàng ${batch.batchNumber || (idx + 1)}`}
                              </span>
                              <span style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)' }}>
                                ({batch.batchPercentage || 0}% khối lượng)
                              </span>
                              {batch.scheduledDeliveryDate && (
                                <span style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                                  <Calendar size={13} /> {new Date(batch.scheduledDeliveryDate).toLocaleDateString('vi-VN')}
                                </span>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                              {renderBatchStatusBadge(batch.status)}
                              {!isPlanReadOnly(selectedPlanForDetail) ? (
                                <button
                                  type="button"
                                  className={bPending ? "btn-ara-primary" : "btn-ara-secondary"}
                                  onClick={() => openVerifyModal(selectedPlanForDetail, batch)}
                                  style={{
                                    fontSize: '0.8rem',
                                    padding: '0.35rem 0.75rem',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.35rem',
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0,
                                  }}
                                >
                                  <ClipboardCheck size={14} style={{ flexShrink: 0 }} />
                                  {bPending ? `Nghiệm thu Đợt ${batch.batchNumber}` : `Xem / Cập nhật Đợt ${batch.batchNumber}`}
                                </button>
                              ) : (
                                <span style={{
                                  fontSize: '0.75rem',
                                  color: '#6B7280',
                                  background: '#F3F4F6',
                                  border: '1px solid #E5E7EB',
                                  padding: '0.2rem 0.55rem',
                                  borderRadius: '4px',
                                  fontWeight: 600,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.25rem',
                                }}>
                                  <Lock size={12} /> Chỉ xem
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Batch Items Table */}
                          <div style={{ padding: '0.75rem 1rem' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', textAlign: 'left' }}>
                              <thead>
                                <tr style={{ color: 'var(--ara-text-muted)', fontSize: '0.76rem', textTransform: 'uppercase', borderBottom: '1px solid var(--ara-border-subtle)' }}>
                                  <th style={{ padding: '0.5rem 0.6rem' }}>Nguyên phụ liệu</th>
                                  <th style={{ padding: '0.5rem 0.6rem', width: '100px' }}>Quy cách / Khổ</th>
                                  <th style={{ padding: '0.5rem 0.6rem', width: '100px' }}>Đơn vị tính</th>
                                  <th style={{ padding: '0.5rem 0.6rem', width: '110px' }}>Kế hoạch đợt</th>
                                  <th style={{ padding: '0.5rem 0.6rem', width: '110px' }}>Thực đạt kiểm định</th>
                                  <th style={{ padding: '0.5rem 0.6rem', width: '100px' }}>Lỗi / Thiếu</th>
                                  <th style={{ padding: '0.5rem 0.6rem' }}>Mô tả lỗi</th>
                                </tr>
                              </thead>
                              <tbody>
                                {bItems.map((item, iIdx) => {
                                  const bRolls = (Array.isArray(item.selectedRolls) && item.selectedRolls.length > 0)
                                    ? item.selectedRolls
                                    : (Array.isArray(item.rollDetails) && item.rollDetails.length > 0 ? item.rollDetails : []);
                                  const isKg = ['KG', 'KILOGRAM'].includes(String(item.rawMaterialId?.unit || item.unitSnapshot || '').toUpperCase());
                                  const qtyUnit = isKg ? 'kg' : 'mét';

                                  return (
                                    <tr key={iIdx} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                                      <td style={{ padding: '0.6rem 0.6rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                          <MaterialImageThumb material={item.rawMaterialId} size={34} />
                                          <div>
                                            <div style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>
                                              {item.rawMaterialId?.materialName || 'Vật tư'}
                                            </div>
                                            <div style={{ fontSize: '0.74rem', color: 'var(--ara-text-muted)' }}>
                                              Mã: {item.rawMaterialId?.materialCode}
                                            </div>
                                          </div>
                                        </div>
                                        {bRolls.length > 0 && (
                                          <div style={{ marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                                            {bRolls.map((r, rIdx) => (
                                              <span
                                                key={rIdx}
                                                style={{
                                                  fontSize: '0.68rem',
                                                  background: '#F0F9FF',
                                                  color: '#0369A1',
                                                  padding: '1px 5px',
                                                  borderRadius: '3px',
                                                  border: '1px solid #BAE6FD',
                                                  fontWeight: 600,
                                                }}
                                              >
                                                <strong>{r.rollCode || `C-${rIdx + 1}`}:</strong> {Number(r.lengthMeters || r.weightKg || 0).toLocaleString('vi-VN')}{qtyUnit}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem', fontSize: '0.8rem', color: 'var(--ara-text-muted)' }}>
                                        {item.rawMaterialId?.widthCm ? `${item.rawMaterialId.widthCm}cm` : '—'}
                                        {item.rawMaterialId?.gsm ? ` · ${item.rawMaterialId.gsm}gsm` : ''}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem' }}>
                                        {formatUnitVi(item.rawMaterialId?.unit, '—')}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem', fontWeight: 700 }}>
                                        {item.plannedQty || 0}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem', fontWeight: 700, color: '#047857' }}>
                                        {item.actualVerifiedPassedQty !== undefined ? item.actualVerifiedPassedQty : '—'}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem', fontWeight: 700, color: Number(item.actualDefectiveOrShortQty) > 0 ? '#B91C1C' : '#6B7280' }}>
                                        {item.actualDefectiveOrShortQty !== undefined ? item.actualDefectiveOrShortQty : '—'}
                                      </td>
                                      <td style={{ padding: '0.6rem 0.6rem', fontSize: '0.8rem', color: 'var(--ara-text-muted)' }}>
                                        {item.defectReason || '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>

                            {/* Batch verification note if verified */}
                            {batch.technicianVerification && (
                              <div style={{
                                marginTop: '0.6rem',
                                padding: '0.6rem 0.8rem',
                                background: batch.technicianVerification.isMatchedWithPlan ? '#F1F8F5' : '#FEF2F2',
                                borderRadius: '4px',
                                border: `1px solid ${batch.technicianVerification.isMatchedWithPlan ? '#A7F3D0' : '#FECACA'}`,
                                fontSize: '0.8rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                flexWrap: 'wrap',
                              }}>
                                <strong>Biên bản kiểm định:</strong>
                                <span>
                                  {batch.technicianVerification.isMatchedWithPlan
                                    ? 'Khớp 100% với kế hoạch nhập'
                                    : `Có sai lệch: ${batch.technicianVerification.deviationSummary || 'Báo cáo sai lệch'}`}
                                </span>
                                {batch.technicianVerification.verifiedAt && (
                                  <span style={{ color: 'var(--ara-text-muted)', marginLeft: 'auto' }}>
                                    Nghiệm thu: {new Date(batch.technicianVerification.verifiedAt).toLocaleString('vi-VN')}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* Single batch fallback card */
                  <div style={{
                    border: '1px solid var(--ara-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '1rem',
                    background: '#FAFAFA',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <div style={{ fontWeight: 700 }}>Giao hàng 1 đợt (Toàn bộ kế hoạch)</div>
                      {!isPlanReadOnly(selectedPlanForDetail) ? (
                        <button
                          type="button"
                          className="btn-ara-primary"
                          onClick={() => openVerifyModal(selectedPlanForDetail, null)}
                          style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}
                        >
                          Nghiệm thu & Gửi Quản lý kho
                        </button>
                      ) : (
                        <span style={{
                          fontSize: '0.75rem',
                          color: '#6B7280',
                          background: '#F3F4F6',
                          border: '1px solid #E5E7EB',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '4px',
                          fontWeight: 600,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                        }}>
                          <Lock size={12} /> Chỉ xem
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* SECTION: Root Plan Aggregated Items */}
              <div style={{ marginBottom: '1.25rem' }}>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.6rem', color: 'var(--ara-noir)' }}>
                  Tổng Hợp Vật Tư Toàn Bộ Kế Hoạch ({selectedPlanForDetail.expectedItems?.length || 0} loại)
                </h3>
                <div style={{ border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.76rem', textTransform: 'uppercase' }}>
                        <th style={{ padding: '0.65rem 0.8rem' }}>Nguyên phụ liệu</th>
                        <th style={{ padding: '0.65rem 0.8rem' }}>Đơn vị tính</th>
                        <th style={{ padding: '0.65rem 0.8rem' }}>Tổng Số Lượng Kế Hoạch</th>
                        <th style={{ padding: '0.65rem 0.8rem' }}>Tổng Thực Đạt Kiểm Định</th>
                        <th style={{ padding: '0.65rem 0.8rem' }}>Tổng Lỗi / Thiếu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(selectedPlanForDetail.expectedItems || []).map((item, idx) => {
                        const rolls = extractInboundLineRolls(item);
                        const unitLbl = formatUnitVi(item.rawMaterialId?.unit, '—');
                        return (
                          <tr key={idx} style={{ borderBottom: '1px solid var(--ara-border-subtle)' }}>
                            <td style={{ padding: '0.65rem 0.8rem' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                <MaterialImageThumb material={item.rawMaterialId} size={34} />
                                <div>
                                  <div style={{ fontWeight: 600 }}>{item.rawMaterialId?.materialName || 'Vật tư'}</div>
                                  <div style={{ fontSize: '0.74rem', color: 'var(--ara-text-muted)' }}>Mã: {item.rawMaterialId?.materialCode}</div>
                                </div>
                              </div>
                              {rolls.length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                                  {rolls.map((r, rIdx) => (
                                    <span key={`${r.code}-${rIdx}`} style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', background: '#f5efe6', border: '1px solid #e2d5c3', color: '#473d33', fontFamily: 'ui-monospace, Consolas, monospace' }}>
                                      {r.code}: <strong>{r.qty} {unitLbl}</strong>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '0.65rem 0.8rem' }}>{unitLbl}</td>
                            <td style={{ padding: '0.65rem 0.8rem', fontWeight: 700 }}>{item.plannedQty || 0}</td>
                            <td style={{ padding: '0.65rem 0.8rem', fontWeight: 700, color: '#047857' }}>{item.actualVerifiedPassedQty || 0}</td>
                            <td style={{ padding: '0.65rem 0.8rem', fontWeight: 700, color: Number(item.actualDefectiveOrShortQty) > 0 ? '#B91C1C' : '#6B7280' }}>
                              {item.actualDefectiveOrShortQty || 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div style={{
              padding: '1rem 1.5rem',
              borderTop: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'flex-end',
              background: 'var(--ara-bg-surface)',
            }}>
              <button
                type="button"
                className="btn-ara-secondary"
                onClick={() => setSelectedPlanForDetail(null)}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: VERIFY PLAN / BATCH & SEND INBOUND REQUEST                      */}
      {/* ========================================================================= */}
      {selectedPlan && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
        }}>
          <div style={{
            background: '#FFFFFF',
            borderRadius: 'var(--radius-md)',
            width: '100%',
            maxWidth: '920px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: 'var(--ara-shadow-lg)',
            overflow: 'hidden',
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '1.25rem 1.5rem',
              borderBottom: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'var(--ara-bg-surface)',
            }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ara-gold)', fontWeight: 700, textTransform: 'uppercase' }}>
                  Nghiệp vụ Kiểm Định Chất Lượng Thực Tế Tại Cửa Kho
                </div>
                <h2 style={{ fontSize: '1.35rem', fontWeight: 700, color: 'var(--ara-noir)', margin: '0.2rem 0 0' }}>
                  Nghiệm Thu: {selectedPlan.planCode}
                  {selectedBatch && (
                    <span style={{ marginLeft: '0.6rem', fontSize: '1rem', color: 'var(--ara-gold)', fontWeight: 600 }}>
                      (Đợt {selectedBatch.batchNumber}/{selectedPlan.totalBatches || selectedPlan.batches?.length || 1} · {selectedBatch.batchPercentage}% {selectedBatch.batchTitle ? `· ${selectedBatch.batchTitle}` : ''})
                    </span>
                  )}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedPlan(null);
                  setSelectedBatch(null);
                }}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1 }}>
              {/* Plan Metadata summary */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: '1rem',
                background: 'var(--ara-bg-surface)',
                padding: '1rem',
                borderRadius: 'var(--radius-sm)',
                marginBottom: '1.25rem',
                fontSize: '0.88rem',
              }}>
                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Nhà cung cấp</span>
                  <strong>{selectedPlan.supplierId?.supplierName}</strong> ({selectedPlan.supplierId?.supplierCode})
                </div>
                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Hợp đồng kinh tế</span>
                  <strong>{selectedPlan.contractId?.contractCode || '—'}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>
                    {selectedBatch ? `Ngày hẹn giao (Đợt ${selectedBatch.batchNumber})` : 'Ngày hẹn giao'}
                  </span>
                  <strong>
                    {(selectedBatch?.scheduledDeliveryDate || selectedPlan.scheduledDeliveryDate)
                      ? new Date(selectedBatch?.scheduledDeliveryDate || selectedPlan.scheduledDeliveryDate).toLocaleDateString('vi-VN')
                      : '—'}
                  </strong>
                </div>
                {selectedBatch && (
                  <div>
                    <span style={{ color: 'var(--ara-text-muted)', display: 'block', fontSize: '0.78rem' }}>Tiến độ đợt giao</span>
                    <strong style={{ color: 'var(--ara-gold)' }}>
                      Đợt {selectedBatch.batchNumber}/{selectedPlan.totalBatches || selectedPlan.batches?.length || 1} ({selectedBatch.batchPercentage}%)
                    </strong>
                  </div>
                )}
              </div>

              {/* Delivery Note / Code */}
              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 600, color: 'var(--ara-noir)', marginBottom: '0.4rem' }}>
                  Số phiếu giao hàng / Vận đơn của nhà cung cấp (nếu có):
                </label>
                <input
                  type="text"
                  placeholder="Ví dụ: NCC-HOA-THO-0921"
                  value={supplierDeliveryCode}
                  onChange={(e) => setSupplierDeliveryCode(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.6rem 0.8rem',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--ara-border)',
                    fontSize: '0.9rem',
                  }}
                />
              </div>

              {/* Verification Items Table */}
              <div style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: 0, color: 'var(--ara-noir)' }}>
                    Chi tiết kiểm định số lượng & lỗi từng loại nguyên phụ liệu
                  </h3>
                  <span style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)' }}>
                    Nhập số lượng thực nhận đạt chuẩn và số lượng lỗi
                  </span>
                </div>

                <div style={{ border: '1px solid var(--ara-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: 'var(--ara-bg-surface)', borderBottom: '1px solid var(--ara-border)', color: 'var(--ara-text-muted)', fontSize: '0.78rem', textTransform: 'uppercase' }}>
                        <th style={{ padding: '0.7rem 0.9rem' }}>Vật tư / Quy cách</th>
                        <th style={{ padding: '0.7rem 0.9rem', width: '90px' }}>Kế hoạch</th>
                        <th style={{ padding: '0.7rem 0.9rem', width: '120px' }}>Thực đạt kiểm định</th>
                        <th style={{ padding: '0.7rem 0.9rem', width: '110px' }}>Lỗi / Thiếu</th>
                        <th style={{ padding: '0.7rem 0.9rem' }}>Mô tả lỗi kiểm định</th>
                      </tr>
                    </thead>
                    <tbody>
                      {verificationItems.map((item, idx) => {
                        const passed = Number(item.actualVerifiedPassedQty) || 0;
                        const defective = Number(item.actualDefectiveOrShortQty) || 0;
                        const planned = Number(item.plannedQty) || 0;
                        const totalActual = Math.round((passed + defective) * 1000) / 1000;
                        const isMismatchSum = Math.abs(totalActual - planned) >= 0.001;
                        const isKg = ['KG', 'KILOGRAM'].includes(String(item.material?.unit || item.unitSnapshot || '').toUpperCase());
                        const qtyUnit = isKg ? 'kg' : 'mét';

                        return (
                          <tr
                            key={`${item.rawMaterialId}-${item.rollCode || idx}`}
                            style={{
                              borderBottom: '1px solid var(--ara-border-subtle)',
                              backgroundColor: isMismatchSum ? '#FFF5F5' : undefined,
                            }}
                          >
                            <td style={{ padding: '0.8rem 0.9rem' }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem' }}>
                                <MaterialImageThumb material={item.material} size={38} />
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 600, color: 'var(--ara-noir)' }}>
                                      {item.material?.materialName || 'Nguyên liệu'}
                                    </span>
                                    {item.rollCode && (
                                      <span
                                        style={{
                                          fontSize: '0.74rem',
                                          fontWeight: 700,
                                          background: '#E0F2FE',
                                          color: '#0369A1',
                                          border: '1px solid #7DD3FC',
                                          padding: '1px 7px',
                                          borderRadius: '4px',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                        }}
                                      >
                                        <Package size={12} color="#0284C7" />
                                        Cuộn {item.rollCode}
                                        {item.totalRollsInMaterial > 1 ? ` (${item.rollIndex}/${item.totalRollsInMaterial})` : ''}
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--ara-text-muted)', marginTop: '2px' }}>
                                    Mã: {item.material?.materialCode} · Đơn vị tính: {formatUnitVi(item.material?.unit || item.unitSnapshot || 'METER')}
                                    {item.material?.color ? ` · Màu: ${translateColorVi(item.material.color)}` : ''}
                                    {item.material?.widthCm ? ` · Khổ: ${item.material.widthCm} cm` : ''}
                                    {item.material?.gsm ? ` · Định lượng: ${item.material.gsm} g/m²` : ''}
                                    {item.rollNote ? ` · Ghi chú cuộn: ${item.rollNote}` : ''}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td style={{ padding: '0.8rem 0.9rem', fontWeight: 700 }}>
                              <div>{planned.toLocaleString('vi-VN')} {item.rollCode ? qtyUnit : formatUnitVi(item.material?.unit || item.unitSnapshot || 'METER')}</div>
                              {item.rollCode && (
                                <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600, marginTop: '2px' }}>
                                  (1 cuộn)
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '0.8rem 0.9rem' }}>
                              <input
                                type="number"
                                min="0"
                                max={planned}
                                value={item.actualVerifiedPassedQty}
                                onChange={(e) => handleItemVerifyChange(idx, 'actualVerifiedPassedQty', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.5rem',
                                  borderRadius: '4px',
                                  border: `1px solid ${isMismatchSum ? '#EF4444' : '#10B981'}`,
                                  backgroundColor: isMismatchSum ? '#FEF2F2' : '#FFFFFF',
                                  fontWeight: 700,
                                  color: isMismatchSum ? '#B91C1C' : '#047857',
                                  fontSize: '0.9rem',
                                }}
                              />
                            </td>
                            <td style={{ padding: '0.8rem 0.9rem' }}>
                              <input
                                type="number"
                                min="0"
                                max={planned}
                                value={item.actualDefectiveOrShortQty}
                                onChange={(e) => handleItemVerifyChange(idx, 'actualDefectiveOrShortQty', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.5rem',
                                  borderRadius: '4px',
                                  border: `1px solid ${isMismatchSum ? '#EF4444' : (defective > 0 ? '#F59E0B' : 'var(--ara-border)')}`,
                                  backgroundColor: isMismatchSum ? '#FEF2F2' : (defective > 0 ? '#FFFBEB' : '#FFFFFF'),
                                  fontWeight: 700,
                                  color: isMismatchSum ? '#B91C1C' : (defective > 0 ? '#B45309' : 'inherit'),
                                  fontSize: '0.9rem',
                                }}
                              />
                            </td>
                            <td style={{ padding: '0.8rem 0.9rem' }}>
                              <input
                                type="text"
                                placeholder="Lệch màu, rách mép, loang sợi..."
                                value={item.defectReason}
                                onChange={(e) => handleItemVerifyChange(idx, 'defectReason', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.5rem',
                                  borderRadius: '4px',
                                  border: '1px solid var(--ara-border)',
                                  fontSize: '0.85rem',
                                }}
                              />
                              {isMismatchSum && (
                                <div style={{ color: '#DC2626', fontSize: '0.74rem', fontWeight: 600, marginTop: '4px', lineHeight: 1.3 }}>
                                  ⚠️ Tổng thực đạt ({passed}) + lỗi/thiếu ({defective}) = {totalActual} khác kế hoạch ({planned}). Vui lòng điều chỉnh để tổng đúng bằng {planned}.
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Conclusion & Deviation */}
              <div style={{
                background: isMatched ? '#F1F8F5' : '#FEF2F2',
                border: `1px solid ${isMatched ? '#A7F3D0' : '#FECACA'}`,
                borderRadius: 'var(--radius-sm)',
                padding: '1.1rem',
                marginBottom: '1.25rem',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.92rem', color: '#065F46' }}>
                    <input
                      type="radio"
                      name="matchingStatus"
                      checked={isMatched}
                      onChange={() => {
                        setIsMatched(true);
                        setCreateInboundRequest(true);
                      }}
                    />
                    <CheckCircle2 size={17} /> Khớp 100% với kế hoạch nhập
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.92rem', color: '#991B1B', marginLeft: '1rem' }}>
                    <input
                      type="radio"
                      name="matchingStatus"
                      checked={!isMatched}
                      onChange={() => {
                        setIsMatched(false);
                        setCreateInboundRequest(false);
                      }}
                    />
                    <AlertTriangle size={17} /> Có sai lệch (thiếu hàng, lỗi ngoại quan)
                  </label>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--ara-noir)', marginBottom: '0.35rem' }}>
                    Ghi chú kết luận kiểm định {!isMatched ? <span style={{ color: '#DC2626' }}>* (bắt buộc nhập khi có sai lệch)</span> : <span style={{ color: 'var(--ara-text-muted)', fontWeight: 400 }}>(tùy chọn)</span>}:
                  </label>
                  <textarea
                    rows={3}
                    placeholder={!isMatched ? "Yêu cầu nhập cụ thể nguyên nhân sai lệch, số lượng thiếu/lỗi, kết quả kiểm định..." : "Nhập ghi chú thêm nếu cần..."}
                    value={deviationSummary}
                    onChange={(e) => setDeviationSummary(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.55rem 0.75rem',
                      borderRadius: 'var(--radius-sm)',
                      border: !isMatched && !deviationSummary.trim() ? '2px solid #EF4444' : '1px solid var(--ara-border)',
                      fontSize: '0.88rem',
                      resize: 'vertical',
                      outline: 'none',
                    }}
                  />
                  {!isMatched && !deviationSummary.trim() && (
                    <div style={{ color: '#DC2626', fontSize: '0.78rem', marginTop: '0.3rem', fontWeight: 500 }}>
                      * Bắt buộc nhập chi tiết sai lệch kiểm định trước khi lưu.
                    </div>
                  )}
                </div>
              </div>

              {/* Auto Create MaterialTicket Checkbox */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <input
                  type="checkbox"
                  id="autoCreateTicketCheckbox"
                  checked={createInboundRequest}
                  onChange={(e) => setCreateInboundRequest(e.target.checked)}
                />
                <label htmlFor="autoCreateTicketCheckbox" style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--ara-noir)', cursor: 'pointer' }}>
                  Tự động sinh Phiếu yêu cầu nhập kho gửi Quản lý kho (chỉ nhập số lượng thực đạt kiểm định)
                </label>
              </div>

              {/* Cảnh báo lỗi bảo toàn số lượng kế hoạch */}
              {verificationItems.some((it) => (Number(it.actualVerifiedPassedQty) || 0) + (Number(it.actualDefectiveOrShortQty) || 0) !== (Number(it.plannedQty) || 0)) && (
                <div style={{
                  padding: '8px 12px',
                  background: '#FEE2E2',
                  border: '1px solid #FCA5A5',
                  borderRadius: 'var(--radius-sm)',
                  color: '#991B1B',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  marginBottom: '0.75rem',
                }}>
                  <AlertTriangle size={16} color="#DC2626" style={{ flexShrink: 0 }} />
                  <span>
                    Chưa khớp số lượng: Tổng số lượng [Thực đạt kiểm định] cộng với [Lỗi / Thiếu] phải bằng đúng số lượng [Kế hoạch] của từng loại nguyên phụ liệu.
                  </span>
                </div>
              )}
            </div>

            {/* Thông báo lỗi / cảnh báo trực tiếp trong Modal */}
            {modalAlert && (
              <div style={{
                margin: '0 1.5rem 0.5rem',
                padding: '10px 14px',
                background: modalAlert.type === 'error' ? '#FEE2E2' : '#ECFDF5',
                border: `1px solid ${modalAlert.type === 'error' ? '#FCA5A5' : '#6EE7B7'}`,
                borderRadius: 'var(--radius-sm)',
                color: modalAlert.type === 'error' ? '#991B1B' : '#065F46',
                fontSize: '0.85rem',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}>
                {modalAlert.type === 'error' ? <AlertTriangle size={18} color="#DC2626" style={{ flexShrink: 0 }} /> : <CheckCircle2 size={18} color="#059669" style={{ flexShrink: 0 }} />}
                <span style={{ flex: 1 }}>{modalAlert.message}</span>
                <button type="button" onClick={() => setModalAlert(null)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit' }}>
                  <X size={15} />
                </button>
              </div>
            )}

            {/* Modal Footer */}
            <div style={{
              padding: '1rem 1.5rem',
              borderTop: '1px solid var(--ara-border)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '0.75rem',
              background: 'var(--ara-bg-surface)',
            }}>
              <button
                type="button"
                className="btn-ara-secondary"
                onClick={() => {
                  setSelectedPlan(null);
                  setSelectedBatch(null);
                }}
                disabled={actionLoading}
              >
                Hủy bỏ
              </button>
              {/* Nút xác nhận gửi kết quả đối soát kế hoạch nhập & tạo yêu cầu nhập kho */}
              <button
                type="button"
                className={isMatched ? "btn-ara-primary" : "btn-ara-secondary"}
                onClick={submitVerification}
                disabled={actionLoading || verificationItems.some((it) => (Number(it.actualVerifiedPassedQty) || 0) + (Number(it.actualDefectiveOrShortQty) || 0) !== (Number(it.plannedQty) || 0))}
                title={verificationItems.some((it) => (Number(it.actualVerifiedPassedQty) || 0) + (Number(it.actualDefectiveOrShortQty) || 0) !== (Number(it.plannedQty) || 0)) ? "Vui lòng điều chỉnh tổng số lượng đạt + lỗi/thiếu đúng bằng kế hoạch" : undefined}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  background: !isMatched ? '#DC2626' : undefined,
                  color: !isMatched ? '#FFFFFF' : undefined,
                  borderColor: !isMatched ? '#B91C1C' : undefined,
                  opacity: verificationItems.some((it) => (Number(it.actualVerifiedPassedQty) || 0) + (Number(it.actualDefectiveOrShortQty) || 0) !== (Number(it.plannedQty) || 0)) ? 0.5 : 1,
                  cursor: verificationItems.some((it) => (Number(it.actualVerifiedPassedQty) || 0) + (Number(it.actualDefectiveOrShortQty) || 0) !== (Number(it.plannedQty) || 0)) ? 'not-allowed' : 'pointer',
                }}
              >
                {actionLoading ? (
                  <RefreshCw size={16} className="spinning" />
                ) : (
                  <Send size={16} />
                )}
                {isMatched
                  ? 'Xác nhận kiểm định & Gửi yêu cầu nhập kho tới Quản lý kho'
                  : createInboundRequest
                    ? 'Lưu biên bản sai lệch & Gửi phần đạt tới Quản lý kho'
                    : 'Lưu biên bản sai lệch kiểm định (Từ chối nhập kho)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* MODAL 3: CREATE DIRECT MATERIAL INBOUND REQUEST (NON-CONTRACT)            */}
      {/* ========================================================================= */}
      <DirectMaterialInboundModal
        open={showDirectModal}
        onClose={() => setShowDirectModal(false)}
        options={options}
        onSuccess={(created) => {
          showAlert(
            'success',
            `Đã tạo phiếu yêu cầu nhập kho ngoài hợp đồng ${created?.ticketCode || ''} gửi Quản lý kho và thông báo Kế toán lập phiếu chi!`
          );
          setShowDirectModal(false);
          if (activeTab === 'REQUESTS') fetchData();
          else setActiveTab('REQUESTS');
        }}
      />

      {detailLightboxUrl && (
        <div
          onClick={() => setDetailLightboxUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            zIndex: 10050,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
            cursor: 'zoom-out',
          }}
        >
          <img
            src={detailLightboxUrl}
            alt="Xem phóng to"
            style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: '8px' }}
          />
        </div>
      )}
    </div>
  );
}
