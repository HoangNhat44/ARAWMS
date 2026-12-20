/*
 * File: DirectMaterialInboundModal.jsx
 * Role: GARMENT_TECHNICIAN (Kỹ thuật viên may / KCS)
 * Description: Modal tạo yêu cầu nhập kho nguyên phụ liệu trực tiếp (ngoài hợp đồng):
 *              - Chọn NCC (từ danh mục hoặc nhập tên ngoài)
 *              - Upload ảnh hóa đơn mua hàng lên Cloudinary (ARASTORE/hoa-don-nhap-nguyen-phu-lieu)
 *              - Chọn NPL (tách Vải / Phụ liệu): Vải khai báo cuộn + 1 ô giá nhập/cuộn chung; Phụ liệu nhập số lượng + đơn giá
 *              - Không chia đợt giao / đợt thanh toán, không có bảng nghiệm thu đạt/lỗi
 *              - Sau khi gửi: thông báo tới Quản lý kho (nhập kho) và Kế toán (lập phiếu chi)
 */
import React, { useMemo, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Send,
  RefreshCw,
  Package,
  UploadCloud,
  AlertCircle,
  Image as ImageIcon,
} from 'lucide-react';
import garmentTechnicalService from '../../services/garmentTechnicalService';
import MaterialSearchSelect from '../accountant/MaterialSearchSelect';
import CurrencyInput from '../common/CurrencyInput';
import { formatUnitVi, translateColorVi } from '../../utils/garmentDisplayVi';

const formatVnd = (val) => `${Math.round(Number(val || 0)).toLocaleString('vi-VN')} ₫`;

const createBlankItem = () => ({
  rawMaterialId: '',
  isFabric: false,
  unit: '',
  quantity: '',
  unitPrice: '',
  rollDetails: [{ rollQty: 1, lengthMeters: 100, rollPrice: '', note: '' }],
});

const computeLineTotals = (item) => {
  if (item.isFabric) {
    const rolls = Array.isArray(item.rollDetails) ? item.rollDetails : [];
    const totalRolls = rolls.reduce((s, r) => s + (Number(r.rollQty) || 0), 0);
    const totalMeters = rolls.reduce((s, r) => s + (Number(r.rollQty) || 0) * (Number(r.lengthMeters) || 0), 0);
    const subtotal = Math.round(
      rolls.reduce((s, r) => s + (Number(r.rollQty) || 0) * (Number(r.rollPrice) || 0), 0)
    );
    return { totalRolls, totalMeters, subtotal };
  }
  const qty = Number(item.quantity) || 0;
  const price = Number(item.unitPrice) || 0;
  return { totalRolls: 0, totalMeters: qty, subtotal: Math.round(qty * price) };
};

export default function DirectMaterialInboundModal({
  open,
  onClose,
  options = {},
  onSuccess,
}) {
  const [supplierId, setSupplierId] = useState('');
  const [isCustomSupplier, setIsCustomSupplier] = useState(false);
  const [supplierName, setSupplierName] = useState('');
  const [supplierDeliveryCode, setSupplierDeliveryCode] = useState('');
  const [note, setNote] = useState('');
  const [items, setItems] = useState([createBlankItem()]);
  const [invoiceImages, setInvoiceImages] = useState([]);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState(null);

  const materials = useMemo(() => options.materials || [], [options.materials]);
  const suppliers = useMemo(() => options.suppliers || [], [options.suppliers]);

  const grandTotal = useMemo(
    () => items.reduce((sum, it) => sum + computeLineTotals(it).subtotal, 0),
    [items]
  );

  if (!open) return null;

  const resetForm = () => {
    setSupplierId('');
    setIsCustomSupplier(false);
    setSupplierName('');
    setSupplierDeliveryCode('');
    setNote('');
    setItems([createBlankItem()]);
    setInvoiceImages([]);
    setErrorMsg('');
    setLightboxUrl(null);
  };

  const handleClose = () => {
    if (submitting || uploadingInvoice) return;
    onClose?.();
  };

  const handleSelectMaterial = (idx, matId) => {
    setErrorMsg('');
    const found = materials.find((m) => String(m._id) === String(matId));
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        if (!found) return createBlankItem();
        const isFabric = found.materialType === 'FABRIC';
        const suggestedRollPrice = found.unitCost ? Math.round(Number(found.unitCost) * 100) : '';
        return {
          rawMaterialId: found._id,
          isFabric,
          unit: found.unit || (isFabric ? 'METER' : 'PIECE'),
          quantity: isFabric ? '' : 1,
          unitPrice: isFabric ? '' : (found.unitCost ? Math.round(Number(found.unitCost)) : ''),
          rollDetails: isFabric
            ? [{ rollQty: 1, lengthMeters: 100, rollPrice: suggestedRollPrice, note: '' }]
            : [],
        };
      })
    );
  };

  const handleLineRollPriceChange = (idx, val) => {
    setErrorMsg('');
    const parsed = val === '' ? '' : Math.max(0, Number(val));
    setItems((prev) =>
      prev.map((it, i) =>
        i !== idx
          ? it
          : {
              ...it,
              rollDetails: (it.rollDetails || []).map((r) => ({ ...r, rollPrice: parsed })),
            }
      )
    );
  };

  const handleRollFieldChange = (idx, rIdx, field, val) => {
    setErrorMsg('');
    let parsed = val;
    if (field === 'rollQty') parsed = val === '' ? '' : Math.max(1, Math.floor(Number(val) || 1));
    if (field === 'lengthMeters') parsed = val === '' ? '' : Math.max(0, Number(val));
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const rolls = [...(it.rollDetails || [])];
        rolls[rIdx] = { ...rolls[rIdx], [field]: parsed };
        return { ...it, rollDetails: rolls };
      })
    );
  };

  const handleAddRoll = (idx) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const rolls = [...(it.rollDetails || [])];
        const last = rolls[rolls.length - 1];
        rolls.push({
          rollQty: 1,
          lengthMeters: last?.lengthMeters || 100,
          rollPrice: last?.rollPrice ?? '',
          note: '',
        });
        return { ...it, rollDetails: rolls };
      })
    );
  };

  const handleRemoveRoll = (idx, rIdx) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const rolls = (it.rollDetails || []).filter((_, ri) => ri !== rIdx);
        return { ...it, rollDetails: rolls };
      })
    );
  };

  const handleInvoiceUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    if (invoiceImages.length + files.length > 5) {
      setErrorMsg('Tối đa chỉ được tải lên 5 ảnh hóa đơn.');
      return;
    }
    for (const f of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        setErrorMsg(`Tệp "${f.name}" không hợp lệ. Chỉ chấp nhận ảnh JPG, PNG hoặc WebP.`);
        return;
      }
      if (f.size > 10 * 1024 * 1024) {
        setErrorMsg(`Ảnh "${f.name}" vượt quá giới hạn 10MB.`);
        return;
      }
    }

    setErrorMsg('');
    setUploadingInvoice(true);
    try {
      const res = await garmentTechnicalService.inbound.uploadInvoiceImages(files);
      const uploaded = Array.isArray(res?.data) ? res.data : [];
      setInvoiceImages((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setErrorMsg(err?.message || 'Lỗi khi tải ảnh hóa đơn lên Cloudinary.');
    } finally {
      setUploadingInvoice(false);
    }
  };

  // Nút gửi tạo yêu cầu nhập nguyên phụ liệu mua trực tiếp và thông báo Kế toán lập phiếu chi
  const handleSubmit = async () => {
    setErrorMsg('');
    const cleanSupName = supplierName.trim();
    if (isCustomSupplier) {
      if (!cleanSupName) {
        setErrorMsg('Vui lòng nhập tên Nhà cung cấp.');
        return;
      }
      if (cleanSupName.length > 160) {
        setErrorMsg('Tên nhà cung cấp tối đa 160 ký tự.');
        return;
      }
    } else if (!supplierId) {
      setErrorMsg('Vui lòng chọn Nhà cung cấp (hoặc chọn "Khác" để nhập tên NCC ngoài).');
      return;
    }

    if (!items.length) {
      setErrorMsg('Vui lòng thêm ít nhất 1 nguyên phụ liệu.');
      return;
    }

    const seenMatIds = new Set();
    const payloadItems = [];

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const lineNo = i + 1;
      if (!it.rawMaterialId) {
        setErrorMsg(`Dòng #${lineNo}: Vui lòng chọn nguyên phụ liệu.`);
        return;
      }
      if (seenMatIds.has(String(it.rawMaterialId))) {
        setErrorMsg(`Dòng #${lineNo}: Không được chọn trùng cùng một nguyên phụ liệu trong phiếu.`);
        return;
      }
      seenMatIds.add(String(it.rawMaterialId));

      if (it.isFabric) {
        const rolls = it.rollDetails || [];
        if (!rolls.length) {
          setErrorMsg(`Dòng #${lineNo}: Vui lòng thêm ít nhất 1 dòng cuộn vải.`);
          return;
        }
        for (let rIdx = 0; rIdx < rolls.length; rIdx += 1) {
          const r = rolls[rIdx];
          const rQty = Number(r.rollQty);
          const rLen = Number(r.lengthMeters);
          const rPrice = Number(r.rollPrice);
          if (!Number.isInteger(rQty) || rQty < 1) {
            setErrorMsg(`Dòng #${lineNo} - Cuộn #${rIdx + 1}: Số lượng cuộn phải là số nguyên từ 1 trở lên.`);
            return;
          }
          if (!Number.isFinite(rLen) || rLen <= 0) {
            setErrorMsg(`Dòng #${lineNo} - Cuộn #${rIdx + 1}: Chiều dài mỗi cuộn phải lớn hơn 0.`);
            return;
          }
          if (!Number.isFinite(rPrice) || rPrice <= 0) {
            setErrorMsg(`Dòng #${lineNo}: Vui lòng nhập giá nhập mỗi cuộn vải lớn hơn 0 đ.`);
            return;
          }
        }
        payloadItems.push({
          rawMaterialId: it.rawMaterialId,
          rollDetails: rolls.map((r) => ({
            rollQty: Math.floor(Number(r.rollQty)),
            lengthMeters: Number(r.lengthMeters),
            rollPrice: Math.round(Number(r.rollPrice)),
            note: String(r.note || '').trim(),
          })),
        });
      } else {
        const qty = Number(it.quantity);
        const price = Number(it.unitPrice);
        if (!Number.isFinite(qty) || qty <= 0) {
          setErrorMsg(`Dòng #${lineNo}: Số lượng phụ liệu phải lớn hơn 0.`);
          return;
        }
        if (!Number.isFinite(price) || price <= 0) {
          setErrorMsg(`Dòng #${lineNo}: Đơn giá phụ liệu phải lớn hơn 0 đ.`);
          return;
        }
        payloadItems.push({
          rawMaterialId: it.rawMaterialId,
          quantity: qty,
          unitPrice: Math.round(price),
        });
      }
    }

    setSubmitting(true);
    try {
      const res = await garmentTechnicalService.inbound.createRequest({
        supplierId: isCustomSupplier ? undefined : supplierId,
        supplierName: isCustomSupplier ? cleanSupName : undefined,
        supplierDeliveryCode: supplierDeliveryCode.trim(),
        note: note.trim(),
        invoiceImages,
        items: payloadItems,
      });
      resetForm();
      onSuccess?.(res?.data);
    } catch (err) {
      setErrorMsg(err?.message || 'Lỗi khi tạo yêu cầu nhập kho ngoài hợp đồng.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '1rem',
      }}
    >
      <div
        style={{
          background: '#FFFFFF',
          borderRadius: '12px',
          width: '100%',
          maxWidth: '920px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.25)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '1.15rem 1.5rem',
            borderBottom: '1px solid var(--ara-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'var(--ara-bg-surface)',
          }}
        >
          <div>
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--ara-noir)', margin: 0 }}>
              Tạo Yêu Cầu Nhập Kho Nguyên Phụ Liệu Ngoài Hợp Đồng
            </h2>
            <div style={{ fontSize: '0.8rem', color: 'var(--ara-text-muted)', marginTop: '2px' }}>
              Mua trực tiếp 1 lần (không chia đợt) · Tự động gửi thông báo tới Quản lý kho và Kế toán lập phiếu chi
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ara-text-muted)', padding: '4px' }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.25rem 1.5rem', overflowY: 'auto', flex: 1 }}>
          {errorMsg && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '0.7rem 0.9rem',
                marginBottom: '1rem',
                borderRadius: '8px',
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                color: '#B91C1C',
                fontSize: '0.85rem',
                fontWeight: 600,
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Thông tin chung */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Nhà cung cấp <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <select
                value={isCustomSupplier ? '__OTHER__' : supplierId}
                onChange={(e) => {
                  const val = e.target.value;
                  setErrorMsg('');
                  if (val === '__OTHER__') {
                    setIsCustomSupplier(true);
                    setSupplierId('');
                  } else {
                    setIsCustomSupplier(false);
                    setSupplierId(val);
                    setSupplierName('');
                  }
                }}
                style={{ width: '100%', padding: '0.55rem', borderRadius: '6px', border: '1px solid var(--ara-border)', fontSize: '0.88rem' }}
              >
                <option value="">-- Chọn nhà cung cấp --</option>
                {suppliers.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.supplierName} ({s.supplierCode})
                  </option>
                ))}
                <option value="__OTHER__">Khác</option>
              </select>
              {isCustomSupplier && (
                <div style={{ marginTop: '0.45rem' }}>
                  <input
                    type="text"
                    maxLength={160}
                    placeholder="Nhập tên nhà cung cấp..."
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '6px', border: '1px solid var(--ara-border)', fontSize: '0.88rem' }}
                  />
                </div>
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Số phiếu giao hàng / Hóa đơn NCC (nếu có)
              </label>
              <input
                type="text"
                placeholder="VD: HD-NCC-102..."
                value={supplierDeliveryCode}
                onChange={(e) => setSupplierDeliveryCode(e.target.value)}
                style={{ width: '100%', padding: '0.55rem', borderRadius: '6px', border: '1px solid var(--ara-border)', fontSize: '0.88rem' }}
              />
            </div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Ghi chú nhập hàng
            </label>
            <input
              type="text"
              placeholder="Ghi chú mua ngoài hợp đồng, lý do nhập gấp..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ width: '100%', padding: '0.55rem', borderRadius: '6px', border: '1px solid var(--ara-border)', fontSize: '0.88rem' }}
            />
          </div>

          {/* Upload ảnh hóa đơn */}
          <div
            style={{
              background: '#F8FAFC',
              border: '1px dashed #94A3B8',
              borderRadius: '8px',
              padding: '0.9rem 1rem',
              marginBottom: '1.25rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <ImageIcon size={16} color="var(--ara-gold)" />
                  Ảnh hóa đơn mua hàng ({invoiceImages.length}/5)
                </div>
                <div style={{ fontSize: '0.76rem', color: '#64748B', marginTop: '2px' }}>
                  Tải ảnh hóa đơn/biên nhận để Kế toán đối chiếu và lập phiếu chi (JPG, PNG, WebP · tối đa 10MB/ảnh).
                </div>
              </div>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '0.45rem 0.85rem',
                  borderRadius: '6px',
                  background: uploadingInvoice ? '#E2E8F0' : '#FFFFFF',
                  border: '1px solid var(--ara-border)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: uploadingInvoice ? 'not-allowed' : 'pointer',
                  color: 'var(--ara-noir)',
                }}
              >
                {uploadingInvoice ? <RefreshCw size={14} className="spinning" /> : <UploadCloud size={14} />}
                {uploadingInvoice ? 'Đang tải lên...' : 'Tải ảnh hóa đơn'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={uploadingInvoice || invoiceImages.length >= 5}
                  onChange={handleInvoiceUpload}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            {invoiceImages.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '10px' }}>
                {invoiceImages.map((img, idx) => (
                  <div
                    key={`${img.url}-${idx}`}
                    style={{
                      position: 'relative',
                      width: '86px',
                      height: '86px',
                      borderRadius: '6px',
                      overflow: 'hidden',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                    }}
                  >
                    <img
                      src={img.url}
                      alt={img.fileName || `Hóa đơn ${idx + 1}`}
                      onClick={() => setLightboxUrl(img.url)}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                    />
                    <button
                      type="button"
                      onClick={() => setInvoiceImages((prev) => prev.filter((_, i) => i !== idx))}
                      title="Xóa ảnh"
                      style={{
                        position: 'absolute',
                        top: '3px',
                        right: '3px',
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        border: 'none',
                        background: 'rgba(15, 23, 42, 0.75)',
                        color: '#FFFFFF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Danh sách nguyên phụ liệu */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
            <h3 style={{ fontSize: '0.95rem', fontWeight: 700, margin: 0 }}>
              Danh sách nguyên phụ liệu nhập ngoài hợp đồng <span style={{ color: '#DC2626' }}>*</span>
            </h3>
            <button
              type="button"
              className="btn-ara-secondary"
              onClick={() => setItems((prev) => [...prev, createBlankItem()])}
              style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <Plus size={14} /> Thêm nguyên phụ liệu
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {items.map((item, idx) => {
              const selectedMat = materials.find((m) => String(m._id) === String(item.rawMaterialId));
              const lineTotals = computeLineTotals(item);
              const sharedRollPrice =
                item.rollDetails?.find((r) => r.rollPrice !== '' && r.rollPrice !== undefined && r.rollPrice !== null)?.rollPrice ?? '';
              const numericSharedPrice = Number(sharedRollPrice || 0);

              return (
                <div
                  key={idx}
                  style={{
                    border: '1px solid var(--ara-border)',
                    borderRadius: '8px',
                    padding: '0.95rem',
                    background: '#FAF8F5',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '0.75rem' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '4px', color: 'var(--ara-noir)' }}>
                        Hạng mục #{idx + 1}{' '}
                        {selectedMat && (
                          <span style={{ fontWeight: 500, color: 'var(--ara-text-muted)' }}>
                            · [{selectedMat.materialCode}] {selectedMat.color ? translateColorVi(selectedMat.color) : ''}
                            {selectedMat.widthCm ? ` · Khổ ${selectedMat.widthCm} cm` : ''}
                            {selectedMat.gsm ? ` · ${selectedMat.gsm} g/m²` : ''}
                          </span>
                        )}
                      </label>
                      <MaterialSearchSelect
                        materials={materials}
                        value={item.rawMaterialId}
                        onChange={(val) => handleSelectMaterial(idx, val)}
                        placeholder="-- Chọn vải hoặc phụ liệu --"
                      />
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        title="Xóa hạng mục này"
                        style={{
                          marginTop: '18px',
                          background: '#FEF2F2',
                          border: '1px solid #FECACA',
                          borderRadius: '6px',
                          color: '#DC2626',
                          padding: '6px 8px',
                          cursor: 'pointer',
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>

                  {/* Chi tiết theo loại: Vải (cuộn) vs Phụ liệu */}
                  {item.rawMaterialId && item.isFabric ? (
                    <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '8px', padding: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                        <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#1E293B', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Package size={15} color="var(--ara-gold)" />
                          Chi tiết Cuộn vải Nhập về
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '11.5px', background: '#E0F2FE', color: '#0369A1', padding: '2px 9px', borderRadius: '6px', fontWeight: 700 }}>
                            {lineTotals.totalRolls} cuộn · Tổng: {lineTotals.totalMeters.toLocaleString('vi-VN')} {formatUnitVi(item.unit)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAddRoll(idx)}
                            style={{
                              fontSize: '11px',
                              padding: '3px 8px',
                              borderRadius: '5px',
                              border: '1px solid #CBD5E1',
                              background: '#FFFFFF',
                              cursor: 'pointer',
                              fontWeight: 600,
                            }}
                          >
                            + Thêm 1 dòng cuộn
                          </button>
                        </div>
                      </div>

                      {/* Giá nhập chung 1 lần cho toàn bộ cuộn trong dòng */}
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '8px',
                          background: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          borderRadius: '6px',
                          padding: '8px 10px',
                          marginBottom: '8px',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                            Giá nhập / cuộn (VNĐ) <span style={{ color: '#DC2626' }}>*</span>
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748B' }}>
                            Nhập 1 lần — tự áp dụng cho cả {lineTotals.totalRolls} cuộn vải trong dòng này.
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <CurrencyInput
                              min="0"
                              placeholder="VD: 500.000"
                              value={sharedRollPrice}
                              onChange={(e) => handleLineRollPriceChange(idx, e.target.value)}
                              style={{
                                width: '140px',
                                padding: '5px 8px',
                                fontSize: '12.5px',
                                fontWeight: 700,
                                color: '#047857',
                                borderRadius: '6px',
                                border: '1px solid #94A3B8',
                                textAlign: 'right',
                              }}
                            />
                            <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#475569' }}>₫ / cuộn</span>
                          </div>
                          {lineTotals.totalRolls > 0 && numericSharedPrice > 0 && (
                            <span
                              style={{
                                fontSize: '11.5px',
                                fontWeight: 700,
                                color: '#047857',
                                background: '#ECFDF5',
                                border: '1px solid #A7F3D0',
                                padding: '3px 9px',
                                borderRadius: '6px',
                              }}
                            >
                              × {lineTotals.totalRolls} cuộn = {formatVnd(lineTotals.subtotal)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Bảng cuộn */}
                      <div style={{ border: '1px solid #E2E8F0', borderRadius: '6px', background: '#FFFFFF', overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                          <thead>
                            <tr style={{ background: '#F1F5F9', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left' }}>
                              <th style={{ padding: '6px 8px', width: '44px', textAlign: 'center' }}>STT</th>
                              <th style={{ padding: '6px 8px', width: '125px' }}>Số lượng *</th>
                              <th style={{ padding: '6px 8px', width: '185px' }}>Chiều dài / cuộn ({formatUnitVi(item.unit)}) *</th>
                              <th style={{ padding: '6px 8px' }}>Ghi chú cuộn</th>
                              <th style={{ padding: '6px 8px', width: '44px', textAlign: 'center' }}>Xóa</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(item.rollDetails || []).map((roll, rIdx) => (
                              <tr key={rIdx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                <td style={{ textAlign: 'center', fontWeight: 600, color: '#64748B' }}>#{rIdx + 1}</td>
                                <td style={{ padding: '4px 8px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <input
                                      type="number"
                                      min="1"
                                      step="1"
                                      value={roll.rollQty}
                                      onChange={(e) => handleRollFieldChange(idx, rIdx, 'rollQty', e.target.value)}
                                      style={{ width: '64px', padding: '3px 6px', fontSize: '12px', fontWeight: 700, borderRadius: '4px', border: '1px solid #CBD5E1' }}
                                    />
                                    <span style={{ color: '#64748B' }}>cuộn</span>
                                  </div>
                                </td>
                                <td style={{ padding: '4px 8px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <input
                                      type="number"
                                      min="0.1"
                                      step="any"
                                      value={roll.lengthMeters}
                                      onChange={(e) => handleRollFieldChange(idx, rIdx, 'lengthMeters', e.target.value)}
                                      style={{ width: '78px', padding: '3px 6px', fontSize: '12px', fontWeight: 700, color: '#0369A1', borderRadius: '4px', border: '1px solid #CBD5E1' }}
                                    />
                                    <span style={{ color: '#64748B' }}>{formatUnitVi(item.unit)}</span>
                                  </div>
                                </td>
                                <td style={{ padding: '4px 8px' }}>
                                  <input
                                    type="text"
                                    placeholder="Ghi chú..."
                                    value={roll.note || ''}
                                    onChange={(e) => handleRollFieldChange(idx, rIdx, 'note', e.target.value)}
                                    style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid #E2E8F0' }}
                                  />
                                </td>
                                <td style={{ textAlign: 'center', padding: '4px 8px' }}>
                                  {(item.rollDetails || []).length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveRoll(idx, rIdx)}
                                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#EF4444' }}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : item.rawMaterialId ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem', background: '#FFFFFF', padding: '0.75rem', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '3px' }}>
                          Số lượng ({formatUnitVi(item.unit)}) <span style={{ color: '#DC2626' }}>*</span>
                        </label>
                        <input
                          type="number"
                          min="0.1"
                          step="any"
                          value={item.quantity}
                          onChange={(e) => {
                            setErrorMsg('');
                            const val = e.target.value;
                            setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, quantity: val } : it)));
                          }}
                          style={{ width: '100%', padding: '0.45rem', borderRadius: '5px', border: '1px solid #CBD5E1', fontWeight: 700 }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '3px' }}>
                          Đơn giá (VNĐ) <span style={{ color: '#DC2626' }}>*</span>
                        </label>
                        <CurrencyInput
                          min="0"
                          placeholder="VD: 50.000"
                          value={item.unitPrice}
                          onChange={(e) => {
                            setErrorMsg('');
                            const val = e.target.value;
                            setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, unitPrice: val } : it)));
                          }}
                          style={{ width: '100%', padding: '0.45rem', borderRadius: '5px', border: '1px solid #CBD5E1', fontWeight: 700, color: '#047857', textAlign: 'right' }}
                        />
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
                        <div style={{ fontSize: '0.75rem', color: '#64748B' }}>Thành tiền</div>
                        <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#047857', padding: '0.35rem 0' }}>
                          {formatVnd(lineTotals.subtotal)}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '1rem 1.5rem',
            borderTop: '1px solid var(--ara-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
            background: 'var(--ara-bg-surface)',
          }}
        >
          <div>
            <span style={{ fontSize: '0.82rem', color: 'var(--ara-text-muted)' }}>Tổng số tiền đề nghị chi: </span>
            <strong style={{ fontSize: '1.15rem', color: '#047857' }}>{formatVnd(grandTotal)}</strong>
          </div>
          <div style={{ display: 'flex', gap: '0.65rem' }}>
            <button
              type="button"
              className="btn-ara-secondary"
              onClick={handleClose}
              disabled={submitting || uploadingInvoice}
            >
              Hủy
            </button>
            {/* Nút gửi yêu cầu nhập kho NPL trực tiếp & thông báo Kế toán */}
            <button
              type="button"
              className="btn-ara-primary"
              onClick={handleSubmit}
              disabled={submitting || uploadingInvoice}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
            >
              {submitting ? <RefreshCw size={15} className="spinning" /> : <Send size={15} />}
              Gửi Yêu Cầu Nhập Kho &amp; Báo Kế Toán
            </button>
          </div>
        </div>
      </div>

      {/* Lightbox xem phóng to ảnh hóa đơn */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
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
            src={lightboxUrl}
            alt="Ảnh hóa đơn"
            style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: '8px', boxShadow: '0 20px 50px rgba(0,0,0,0.4)' }}
          />
        </div>
      )}
    </div>
  );
}
