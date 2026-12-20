import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import MaterialImageThumb from '../common/MaterialImageThumb';

const isFabricMaterial = (mat) =>
  String(mat?.materialType || '').toUpperCase() === 'FABRIC' ||
  String(mat?.category || '').toUpperCase() === 'FABRIC_ROLL';

const normalizeText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

const formatMaterialSpecs = (mat) => {
  const fabric = isFabricMaterial(mat);
  const parts = [];
  if (mat?.color) parts.push(`Màu: ${mat.color}`);
  else if (fabric) parts.push('Màu: —');
  if (mat?.widthCm) parts.push(`Khổ: ${mat.widthCm} cm`);
  else if (fabric) parts.push('Khổ: —');
  if (mat?.gsm) parts.push(`Định lượng: ${mat.gsm} g/m²`);
  else if (fabric) parts.push('Định lượng: —');
  return parts;
};

/** Dropdown chọn nguyên phụ liệu có ô tìm kiếm nhỏ và tách riêng 2 nhóm Vải / Phụ liệu. */
export default function MaterialSearchSelect({ materials = [], value = '', onChange, hasError = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [typeTab, setTypeTab] = useState('ALL');
  const rootRef = useRef(null);
  const searchInputRef = useRef(null);

  const selected = useMemo(
    () => materials.find((m) => String(m._id || m.id) === String(value)),
    [materials, value]
  );

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const { fabricItems, auxItems } = useMemo(() => {
    const q = normalizeText(query.trim());
    const matches = (mat) => {
      if (!q) return true;
      const haystack = normalizeText(
        `${mat.materialCode || ''} ${mat.materialName || ''} ${mat.color || ''} ${mat.widthCm || ''} ${mat.gsm || ''}`
      );
      return haystack.includes(q);
    };
    const fabrics = [];
    const aux = [];
    for (const mat of materials) {
      if (!matches(mat)) continue;
      if (isFabricMaterial(mat)) fabrics.push(mat);
      else aux.push(mat);
    }
    return { fabricItems: fabrics, auxItems: aux };
  }, [materials, query]);

  const showFabrics = typeTab !== 'AUXILIARY' && fabricItems.length > 0;
  const showAux = typeTab !== 'FABRIC' && auxItems.length > 0;

  const handleSelect = (matId) => {
    onChange?.(matId);
    setOpen(false);
    setQuery('');
  };

  const renderGroup = (title, items, badgeStyle) => (
    <div>
      <div
        style={{
          padding: '6px 10px',
          fontSize: '11px',
          fontWeight: 700,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderTop: '1px solid #EFE7DC',
          borderBottom: '1px solid #EFE7DC',
          ...badgeStyle,
        }}
      >
        <span>{title}</span>
        <span>{items.length}</span>
      </div>
      {items.map((mat) => {
        const matId = String(mat._id || mat.id);
        const active = matId === String(value);
        const specs = formatMaterialSpecs(mat);
        return (
          <div
            key={matId}
            role="option"
            aria-selected={active}
            tabIndex={0}
            onClick={() => handleSelect(matId)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleSelect(matId);
              }
            }}
            style={{
              width: '100%',
              textAlign: 'left',
              padding: '8px 10px',
              border: 'none',
              background: active ? '#EEF2FF' : '#FFFFFF',
              color: active ? '#1D4ED8' : '#1E293B',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              fontSize: '13px',
              borderBottom: '1px solid #F1EAE0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%' }}>
              <MaterialImageThumb material={mat} size={28} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                  <strong style={{ fontWeight: active ? 700 : 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {mat.materialName}
                  </strong>
                  {mat.materialCode && (
                    <code
                      style={{
                        fontSize: '11px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        background: active ? '#DBEAFE' : '#F3EDE4',
                        color: active ? '#1E40AF' : '#574F46',
                        flexShrink: 0,
                      }}
                    >
                      {mat.materialCode}
                    </code>
                  )}
                </div>
                {specs.length > 0 && (
                  <div style={{ fontSize: '11.5px', color: active ? '#3B82F6' : '#64748B', lineHeight: 1.35 }}>
                    {specs.join(' · ')}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div ref={rootRef} style={{ position: 'relative', width: '100%' }}>
      <button
        type="button"
        className={`wms-select ${hasError ? 'is-invalid' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          textAlign: 'left',
          cursor: 'pointer',
          backgroundImage: 'none',
          paddingRight: '10px',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {selected ? (
            <>
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '4px',
                  flexShrink: 0,
                  background: isFabricMaterial(selected) ? '#FEF3C7' : '#E0F2FE',
                  color: isFabricMaterial(selected) ? '#92400E' : '#0369A1',
                }}
              >
                {isFabricMaterial(selected) ? 'Vải' : 'Phụ liệu'}
              </span>
              <span
                style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
                title={[selected.materialName, ...formatMaterialSpecs(selected), selected.materialCode].filter(Boolean).join(' · ')}
              >
                {selected.materialName}
                {selected.color ? ` · ${selected.color}` : ''}
                {selected.widthCm ? ` · ${selected.widthCm} cm` : ''}
                {selected.gsm ? ` · ${selected.gsm} g/m²` : ''}
                {selected.materialCode ? ` (${selected.materialCode})` : ''}
              </span>
            </>
          ) : (
            <span style={{ color: '#64748B' }}>
              {materials.length > 0
                ? '-- Chọn nguyên phụ liệu --'
                : '-- Chưa có nguyên phụ liệu nào trong hệ thống --'}
            </span>
          )}
        </span>
        <ChevronDown
          size={15}
          style={{
            flexShrink: 0,
            color: '#64748B',
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.15s ease',
          }}
        />
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            minWidth: '300px',
            background: '#FFFFFF',
            border: '1px solid #D6C7B2',
            borderRadius: '8px',
            boxShadow: '0 12px 30px rgba(15, 23, 42, 0.16)',
            zIndex: 60,
            overflow: 'hidden',
          }}
        >
          {/* Ô tìm kiếm nhỏ */}
          <div style={{ padding: '8px', borderBottom: '1px solid #EFE7DC', background: '#FCF9F5' }}>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search size={13} style={{ position: 'absolute', left: '9px', color: '#8A8175', pointerEvents: 'none' }} />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo tên, mã, màu, khổ hoặc định lượng..."
                style={{
                  width: '100%',
                  padding: '6px 26px 6px 28px',
                  fontSize: '12.5px',
                  border: '1px solid #D8CBB8',
                  borderRadius: '6px',
                  background: '#FFFFFF',
                  outline: 'none',
                }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Xóa tìm kiếm"
                  style={{
                    position: 'absolute',
                    right: '6px',
                    border: 'none',
                    background: 'transparent',
                    color: '#8A8175',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'inline-flex',
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {/* Bộ lọc nhanh Vải / Phụ liệu */}
            <div style={{ display: 'flex', gap: '5px', marginTop: '6px' }}>
              {[
                { key: 'ALL', label: `Tất cả (${fabricItems.length + auxItems.length})` },
                { key: 'FABRIC', label: `Vải (${fabricItems.length})` },
                { key: 'AUXILIARY', label: `Phụ liệu (${auxItems.length})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTypeTab(tab.key)}
                  style={{
                    flex: 1,
                    padding: '3px 6px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    borderRadius: '5px',
                    cursor: 'pointer',
                    border: `1px solid ${typeTab === tab.key ? '#8A6A46' : '#E2D6C5'}`,
                    background: typeTab === tab.key ? '#8A6A46' : '#FFFFFF',
                    color: typeTab === tab.key ? '#FFFFFF' : '#574F46',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Danh sách tách riêng Vải & Phụ liệu */}
          <div style={{ maxHeight: '260px', overflowY: 'auto' }}>
            {showFabrics &&
              renderGroup('Vải', fabricItems, {
                background: '#FFFBEB',
                color: '#92400E',
              })}
            {showAux &&
              renderGroup('Phụ liệu', auxItems, {
                background: '#F0F9FF',
                color: '#0369A1',
              })}
            {!showFabrics && !showAux && (
              <div style={{ padding: '14px 10px', textAlign: 'center', fontSize: '12.5px', color: '#64748B' }}>
                Không tìm thấy nguyên phụ liệu phù hợp.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
