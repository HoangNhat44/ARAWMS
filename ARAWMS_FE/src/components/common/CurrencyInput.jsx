import React from 'react';

/** Định dạng chuỗi/số tiền sang dạng phân cách hàng nghìn bằng dấu chấm (VD: 500000 -> "500.000"). */
export const formatVndInput = (value) => {
  if (value === '' || value === null || value === undefined) return '';
  const digits = String(value).replace(/\D/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

/**
 * Ô nhập tiền VNĐ tự động định dạng phân cách hàng nghìn (500.000) khi người dùng nhập.
 * Trả về chuỗi số thuần (vd "500000" hoặc "") qua `onChange(e)` (`e.target.value`) và `onValueChange(val)`
 * để tương thích trực tiếp với mọi handler hiện có.
 */
export default function CurrencyInput({
  value,
  onChange,
  onValueChange,
  min,
  max,
  step, // bỏ qua vì dùng type="text"
  ...rest
}) {
  const formatted = formatVndInput(value);

  const handleChange = (event) => {
    const rawDigits = String(event.target.value || '').replace(/\D/g, '');
    let normalized = rawDigits ? rawDigits.replace(/^0+(?=\d)/, '') : '';
    if (normalized !== '' && max !== undefined && max !== null && max !== '') {
      const maxNum = Number(max);
      if (Number.isFinite(maxNum) && Number(normalized) > maxNum) {
        normalized = String(Math.max(0, Math.floor(maxNum)));
      }
    }
    onValueChange?.(normalized);
    if (onChange) {
      onChange({
        ...event,
        target: {
          ...event.target,
          name: rest.name,
          value: normalized,
        },
        currentTarget: {
          ...event.currentTarget,
          name: rest.name,
          value: normalized,
        },
      });
    }
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      value={formatted}
      onChange={handleChange}
    />
  );
}
