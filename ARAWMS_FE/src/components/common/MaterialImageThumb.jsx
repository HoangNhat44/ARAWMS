import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon, X, ChevronLeft, ChevronRight } from 'lucide-react';

export function getMaterialImageList(source, fallbackUrl, fallbackImages) {
  const candidates = [];
  const pushItem = (item) => {
    if (!item) return;
    const url = typeof item === 'string' ? item : item.url;
    if (url && typeof url === 'string' && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  const sources = [
    fallbackImages,
    source?.images,
    source?.materialImages,
    source?.rawMaterial?.images,
    source?.rawMaterialId && typeof source.rawMaterialId === 'object' ? source.rawMaterialId.images : null,
  ];
  for (const arr of sources) {
    if (Array.isArray(arr)) {
      arr.forEach(pushItem);
    }
  }

  pushItem(fallbackUrl);
  pushItem(source?.imageUrl);
  pushItem(source?.materialImageUrl);
  pushItem(source?.rawMaterial?.imageUrl);
  if (source?.rawMaterialId && typeof source.rawMaterialId === 'object') {
    pushItem(source.rawMaterialId.imageUrl);
  }

  return candidates;
}

export default function MaterialImageThumb({
  material,
  imageUrl,
  images,
  name,
  size = 38,
  showEmpty = true,
  style,
}) {
  const urls = getMaterialImageList(material, imageUrl, images);
  const [openIdx, setOpenIdx] = useState(null);

  useEffect(() => {
    if (openIdx === null) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpenIdx(null);
      if (e.key === 'ArrowRight' && urls.length > 1) {
        setOpenIdx((prev) => (prev + 1) % urls.length);
      }
      if (e.key === 'ArrowLeft' && urls.length > 1) {
        setOpenIdx((prev) => (prev - 1 + urls.length) % urls.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openIdx, urls.length]);

  const label =
    name ||
    material?.materialName ||
    material?.materialNameSnapshot ||
    material?.rawMaterialId?.materialName ||
    'Ảnh nguyên phụ liệu';

  if (urls.length === 0) {
    if (!showEmpty) return null;
    return (
      <span
        title="Chưa có ảnh nguyên phụ liệu"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size,
          height: size,
          minWidth: size,
          borderRadius: 7,
          border: '1px dashed #DED5C7',
          background: '#FAF7F2',
          color: '#B8ADA0',
          flexShrink: 0,
          ...style,
        }}
      >
        <ImageIcon size={Math.max(13, Math.round(size * 0.42))} />
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpenIdx(0);
        }}
        title={`Xem ảnh ${label} (${urls.length} ảnh)`}
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size,
          height: size,
          minWidth: size,
          padding: 0,
          borderRadius: 7,
          border: '1px solid #E2D8C8',
          background: '#FAF7F2',
          overflow: 'hidden',
          cursor: 'zoom-in',
          flexShrink: 0,
          ...style,
        }}
      >
        <img
          src={urls[0]}
          alt={label}
          loading="lazy"
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
        {urls.length > 1 && (
          <span
            style={{
              position: 'absolute',
              right: 2,
              bottom: 2,
              padding: '0 4px',
              borderRadius: 4,
              background: 'rgba(20, 18, 16, 0.78)',
              color: '#FFFFFF',
              fontSize: 10,
              fontWeight: 700,
              lineHeight: '14px',
            }}
          >
            +{urls.length - 1}
          </span>
        )}
      </button>

      {openIdx !== null &&
        createPortal(
          <div
            onClick={(e) => {
              e.stopPropagation();
              setOpenIdx(null);
            }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(18, 16, 14, 0.78)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: '#FFFFFF',
                borderRadius: 12,
                maxWidth: 720,
                width: '100%',
                overflow: 'hidden',
                boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid #EAE2D6',
                  background: '#FAF7F2',
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 700, color: '#1F1B17' }}>
                  {label}
                  {urls.length > 1 && (
                    <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 500, color: '#7D6F5D' }}>
                      ({openIdx + 1}/{urls.length})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setOpenIdx(null)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    color: '#5C5043',
                    padding: 4,
                    display: 'inline-flex',
                  }}
                  aria-label="Đóng"
                >
                  <X size={18} />
                </button>
              </div>

              <div
                style={{
                  position: 'relative',
                  background: '#171513',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: 320,
                  maxHeight: '68vh',
                }}
              >
                <img
                  src={urls[openIdx]}
                  alt={`${label} ${openIdx + 1}`}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '68vh',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
                {urls.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setOpenIdx((prev) => (prev - 1 + urls.length) % urls.length)}
                      style={{
                        position: 'absolute',
                        left: 12,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        border: 'none',
                        background: 'rgba(255,255,255,0.9)',
                        color: '#1F1B17',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      aria-label="Ảnh trước"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenIdx((prev) => (prev + 1) % urls.length)}
                      style={{
                        position: 'absolute',
                        right: 12,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        border: 'none',
                        background: 'rgba(255,255,255,0.9)',
                        color: '#1F1B17',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      aria-label="Ảnh tiếp theo"
                    >
                      <ChevronRight size={18} />
                    </button>
                  </>
                )}
              </div>

              {urls.length > 1 && (
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    padding: '10px 16px',
                    overflowX: 'auto',
                    background: '#FAF7F2',
                    borderTop: '1px solid #EAE2D6',
                  }}
                >
                  {urls.map((u, i) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setOpenIdx(i)}
                      style={{
                        width: 48,
                        height: 48,
                        padding: 0,
                        borderRadius: 6,
                        overflow: 'hidden',
                        border: i === openIdx ? '2px solid #8A6D46' : '1px solid #DDD3C3',
                        cursor: 'pointer',
                        flexShrink: 0,
                        background: '#FFF',
                      }}
                    >
                      <img src={u} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
