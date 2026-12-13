/**
 * ============================================================================
 * @title        : Customer Profile Panel (CRM, UC-75)
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-14
 * @description  : Xem / chỉnh sửa hồ sơ khách hàng, thẻ phân loại và lịch sử tương tác.
 *                 (Refactor 2026-10-28: giao diện chỉ dùng Bootstrap / React-Bootstrap.)
 * @module       : Conversational Commerce / CRM
 * @layer        : Front-end
 * ============================================================================
 */

import React, { useState, useEffect } from 'react';
import { extractErrorMessage, toastWarning } from '../../utils/globalToast';
import { Card, Form, InputGroup, Button, Badge, Alert, Row, Col, ListGroup, CloseButton, Stack } from 'react-bootstrap';
import { sellerService } from '../../services/sellerService';
import { SkeletonBlock } from '../common/Skeleton';
import { Icon, Avatar, EmptyState, formatVnd } from './SellerUi';

/** Một dòng thông tin dạng icon + nhãn + giá trị (chế độ xem). */
const InfoRow = ({ icon, label, children }) => (
  <div className="d-flex align-items-start gap-2">
    <Icon name={icon} className="text-warning-emphasis mt-1" />
    <div className="flex-grow-1">
      <div className="text-secondary small">{label}</div>
      <div className="fw-semibold">{children}</div>
    </div>
  </div>
);

const CustomerProfilePanel = ({ customer, conversationId, onCustomerUpdated }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
    email: '',
    fullAddress: '',
    tagInput: '',
  });
  const [tags, setTags] = useState([]);
  const [interactionHistory, setInteractionHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const QUICK_TAGS = ['Khách mới', 'Khách cũ', 'Khách VIP', 'Cần tư vấn'];

  const handleToggleQuickTag = async (tag) => {
    const custId = customer?._id || customer?.id;
    if (!custId) return;
    const currentTags = Array.isArray(customer.tags) ? [...customer.tags] : [];
    let updatedTags;
    if (currentTags.includes(tag)) {
      updatedTags = currentTags.filter((t) => t !== tag);
    } else {
      if (tag === 'Khách mới') {
        updatedTags = [...currentTags.filter((t) => t !== 'Khách cũ'), 'Khách mới'];
      } else if (tag === 'Khách cũ') {
        updatedTags = [...currentTags.filter((t) => t !== 'Khách mới'), 'Khách cũ'];
      } else {
        updatedTags = [...currentTags, tag];
      }
    }

    try {
      setSaving(true);
      const res = await sellerService.updateCustomer(custId, { tags: updatedTags });
      if (res.success && res.data) {
        if (onCustomerUpdated) onCustomerUpdated(res.data);
      }
    } catch (err) {
      toastWarning(extractErrorMessage(err, 'Không thể gắn nhãn nhanh cho khách hàng.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFormQuickTag = (tag) => {
    let updatedTags;
    if (tags.includes(tag)) {
      updatedTags = tags.filter((t) => t !== tag);
    } else {
      if (tag === 'Khách mới') {
        updatedTags = [...tags.filter((t) => t !== 'Khách cũ'), 'Khách mới'];
      } else if (tag === 'Khách cũ') {
        updatedTags = [...tags.filter((t) => t !== 'Khách mới'), 'Khách cũ'];
      } else {
        updatedTags = [...tags, tag];
      }
    }
    setTags(updatedTags);
  };

  useEffect(() => {
    if (customer) {
      setFormData({
        fullName: customer.fullName || '',
        phone: customer.phone || '',
        email: customer.email || '',
        fullAddress: customer.addresses?.[0]?.fullAddress || '',
        tagInput: '',
      });
      setTags(customer.tags || []);
      const custId = customer._id || customer.id;
      if (custId) void fetchInteractionHistory(custId);
    }
  }, [customer]);

  const fetchInteractionHistory = async (customerId) => {
    if (!customerId) return;
    try {
      setLoadingHistory(true);
      const res = await sellerService.getCustomerInteractionHistory(customerId);
      if (res.success) {
        setInteractionHistory(res.data || []);
      }
    } catch (err) {
      toastWarning(extractErrorMessage(err, 'Không thể tải lịch sử tương tác khách hàng.'));
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleAddTag = (e) => {
    e.preventDefault();
    if (formData.tagInput.trim() && !tags.includes(formData.tagInput.trim())) {
      setTags([...tags, formData.tagInput.trim()]);
      setFormData({ ...formData, tagInput: '' });
    }
  };

  const handleRemoveTag = (tagToRemove) => {
    setTags(tags.filter((t) => t !== tagToRemove));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!customer?._id) return;

    try {
      setSaving(true);
      setMessage('');

      const updatePayload = {
        fullName: formData.fullName,
        phone: formData.phone,
        email: formData.email,
        tags,
        conversationId,
        addresses: formData.fullAddress
          ? [
              {
                recipientName: formData.fullName,
                phone: formData.phone,
                fullAddress: formData.fullAddress,
                isDefault: true,
              },
            ]
          : [],
      };

      const custId = customer?._id || customer?.id;
      const res = await sellerService.updateCustomer(custId, updatePayload);
      if (res.success) {
        setMessage('Cập nhật hồ sơ khách hàng thành công!');
        setIsEditing(false);
        if (onCustomerUpdated) onCustomerUpdated(res.data);
      }
    } catch (err) {
      setMessage(`Lỗi: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  if (!customer) {
    return <EmptyState icon="person" title="Chưa có thông tin khách hàng được chọn" />;
  }

  const setField = (key) => (e) => setFormData({ ...formData, [key]: e.target.value });

  return (
    <div className="d-flex flex-column h-100 small">
      {/* Customer Header Card */}
      <Card className="mb-3 bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)' }}>
        <Card.Body>
          <div className="d-flex align-items-center justify-content-between">
            <Stack direction="horizontal" gap={2}>
              <Avatar name={customer.fullName} size={42} />
              <div>
                <div className="fw-bold" style={{ color: 'var(--wms-text-primary, #141210)', fontSize: '0.95rem' }}>{customer.fullName}</div>
                <Stack direction="horizontal" gap={1}>
                  <span className="badge rounded-pill px-2 py-0.5" style={{ backgroundColor: '#FFFBEB', color: '#D97706', border: '1px solid #FDE68A', fontSize: '10.5px' }}>
                    {customer.customerCode || 'CHƯA_CÓ_MÃ'}
                  </span>
                  {customer.facebookPsid && (
                    <span className="badge rounded-pill px-2 py-0.5" style={{ backgroundColor: 'var(--wms-primary-subtle, #EFE6DA)', color: 'var(--wms-secondary, #574F46)', border: '1px solid var(--wms-border, #C8B9A6)', fontSize: '10px' }}>
                      Messenger Linked
                    </span>
                  )}
                </Stack>
              </div>
            </Stack>
            <Button
              size="sm"
              className="btn-wms-default rounded-circle p-2"
              onClick={() => setIsEditing(!isEditing)}
              title={isEditing ? 'Hủy sửa' : 'Chỉnh sửa hồ sơ'}
            >
              <Icon name={isEditing ? 'x-lg' : 'pencil'} />
            </Button>
          </div>

          {/*
           * ====================================================================================================================================
           * [BẢNG TRA CỨU NGUỒN GỐC SỐ LIỆU & HÀM XỬ LÝ - TAB HỒ SƠ KHÁCH HÀNG (CRM PANEL)]
           * ====================================================================================================================================
           * | STT | Mục trên UI (Số liệu / Trường)  | Hàm FE & Trường hiển thị               | API, Hàm BE & Nguồn DB (Collection.field)                           | Nghiệp vụ / Công thức / Điều kiện                 |
           * |-----|---------------------------------|----------------------------------------|---------------------------------------------------------------------|---------------------------------------------------|
           * | 1   | Thẻ "Tổng đơn hàng"             | customer.totalOrders                   | GET /api/conversations/customers/:id -> customers.totalOrders       | +1 khi createDirectOrder/POS; -1 khi cancelOrder  |
           * | 2   | Thẻ "Tổng chi tiêu"             | formatVnd(customer.totalSpent)         | GET /api/conversations/customers/:id -> customers.totalSpent        | +totalOrderAmount khi đặt; -tổng khi hủy đơn      |
           * | 3   | Thông tin liên hệ & Địa chỉ     | formData.{fullName,phone,email,address}| PUT /api/conversations/customers/:id -> crmProfile.updateCustomer() | Lưu địa chỉ mặc định vào customers.addresses[0]   |
           * | 4   | Thẻ phân loại khách (Tags)      | formData.tags -> handleSave()          | customers.tags[] <-> chat_conversations.tags[]                      | Đồng bộ 2 chiều khi thêm/gỡ tag ở hồ sơ           |
           * ====================================================================================================================================
           */}
          <Row className="g-2 mt-2 text-center">
            <Col xs={6}>
              <Card body className="py-2.5 bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)', borderRadius: '8px' }}>
                <div style={{ color: 'var(--wms-text-secondary, #574F46)', fontSize: '11px' }}>Tổng đơn hàng</div>
                <div className="fw-bold fs-6 tabular-nums" style={{ color: 'var(--wms-text-primary, #141210)' }}>{customer.totalOrders || 0} đơn</div>
              </Card>
            </Col>
            <Col xs={6}>
              <Card body className="py-2.5 bg-white" style={{ border: '1px solid var(--wms-border, #C8B9A6)', borderRadius: '8px' }}>
                <div style={{ color: 'var(--wms-text-secondary, #574F46)', fontSize: '11px' }}>Tổng chi tiêu</div>
                <div className="fw-bold fs-6 tabular-nums" style={{ color: 'var(--wms-accent, #8A6A46)' }}>{formatVnd(customer.totalSpent)}</div>
              </Card>
            </Col>
          </Row>
        </Card.Body>
      </Card>

      {message && (
        <Alert variant={message.startsWith('Lỗi') ? 'danger' : 'success'} className="py-2 text-center">
          {message}
        </Alert>
      )}

      {/* Profile Form / View */}
      <div className="flex-grow-1 overflow-auto">
        {isEditing ? (
          <Form onSubmit={handleSave} className="d-flex flex-column gap-2">
            <Form.Group controlId="crm-fullName">
              <Form.Label className="small mb-1" style={{ color: 'var(--wms-text-primary, #141210)', fontWeight: 600 }}>Họ và tên</Form.Label>
              <Form.Control size="sm" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }} value={formData.fullName} onChange={setField('fullName')} required />
            </Form.Group>

            <Form.Group controlId="crm-phone">
              <Form.Label className="small mb-1" style={{ color: 'var(--wms-text-primary, #141210)', fontWeight: 600 }}>Số điện thoại</Form.Label>
              <Form.Control size="sm" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }} value={formData.phone} onChange={setField('phone')} />
            </Form.Group>

            <Form.Group controlId="crm-email">
              <Form.Label className="small mb-1" style={{ color: 'var(--wms-text-primary, #141210)', fontWeight: 600 }}>Email</Form.Label>
              <Form.Control size="sm" type="email" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }} value={formData.email} onChange={setField('email')} />
            </Form.Group>

            <Form.Group controlId="crm-address">
              <Form.Label className="small mb-1" style={{ color: 'var(--wms-text-primary, #141210)', fontWeight: 600 }}>Địa chỉ nhận hàng</Form.Label>
              <Form.Control size="sm" as="textarea" rows={2} style={{ borderColor: 'var(--wms-border, #C8B9A6)' }} value={formData.fullAddress} onChange={setField('fullAddress')} />
            </Form.Group>

            <Form.Group controlId="crm-tag">
              <Form.Label className="small mb-1" style={{ color: 'var(--wms-text-primary, #141210)', fontWeight: 600 }}>Thẻ phân loại</Form.Label>
              <div className="d-flex flex-wrap gap-1 mb-2">
                {QUICK_TAGS.map((qTag) => {
                  const isActive = tags.includes(qTag);
                  return (
                    <button
                      key={qTag}
                      type="button"
                      onClick={() => handleToggleFormQuickTag(qTag)}
                      className="btn btn-sm py-0 px-2 rounded"
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        backgroundColor: isActive ? '#FEF0C7' : '#FFFFFF',
                        color: isActive ? '#9A5B06' : '#574F46',
                        border: `1px solid ${isActive ? '#F5B95F' : '#C8B9A6'}`,
                      }}
                    >
                      {isActive ? '✓ ' : '+ '}
                      {qTag}
                    </button>
                  );
                })}
              </div>
              <InputGroup size="sm" className="mb-2">
                <Form.Control placeholder="Thêm thẻ khác..." style={{ borderColor: 'var(--wms-border, #C8B9A6)' }} value={formData.tagInput} onChange={setField('tagInput')} />
                <Button className="btn-wms-default" onClick={handleAddTag}><Icon name="plus-lg" /></Button>
              </InputGroup>
              <div className="d-flex flex-wrap gap-1">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="badge rounded px-2 py-1 d-inline-flex align-items-center gap-1"
                    style={{ backgroundColor: '#FEF0C7', color: '#9A5B06', border: '1px solid #F5B95F', fontSize: '11px' }}
                  >
                    {t}
                    <CloseButton style={{ fontSize: '0.5rem' }} onClick={() => handleRemoveTag(t)} aria-label={`Xóa thẻ ${t}`} />
                  </span>
                ))}
              </div>
            </Form.Group>

            <div className="d-flex justify-content-end gap-2 pt-2">
              <Button size="sm" className="btn-wms-default" onClick={() => setIsEditing(false)}>Hủy</Button>
              <Button size="sm" className="btn-wms-primary" type="submit" disabled={saving}>
                <Icon name="save" className="me-1" />{saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </div>
          </Form>
        ) : (
          <Stack gap={3}>
            <InfoRow icon="telephone" label="Số điện thoại">{customer.phone || 'Chưa cập nhật'}</InfoRow>
            <InfoRow icon="envelope" label="Email">{customer.email || 'Chưa cập nhật'}</InfoRow>
            <InfoRow icon="geo-alt" label="Địa chỉ giao hàng">
              {customer.addresses?.[0]?.fullAddress || 'Chưa cập nhật'}
            </InfoRow>
            <InfoRow icon="tag" label="Thẻ phân loại">
              <div className="d-flex flex-column gap-1 mt-1">
                <div className="d-flex flex-wrap gap-1">
                  {QUICK_TAGS.map((qTag) => {
                    const isActive = (customer.tags || []).includes(qTag);
                    return (
                      <button
                        key={qTag}
                        type="button"
                        disabled={saving}
                        onClick={() => handleToggleQuickTag(qTag)}
                        className="btn btn-sm py-0 px-2 rounded"
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          backgroundColor: isActive ? '#FEF0C7' : '#FFFFFF',
                          color: isActive ? '#9A5B06' : '#574F46',
                          border: `1px solid ${isActive ? '#F5B95F' : '#C8B9A6'}`,
                          cursor: 'pointer',
                        }}
                        title={`Bấm để ${isActive ? 'bỏ nhãn' : 'gắn nhãn'} ${qTag}`}
                      >
                        {isActive ? '✓ ' : '+ '}
                        {qTag}
                      </button>
                    );
                  })}
                </div>
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {customer.tags && customer.tags.length > 0 ? (
                    customer.tags.map((t) => (
                      <span
                        key={t}
                        className="badge rounded px-2 py-0.5"
                        style={{ backgroundColor: '#FEF0C7', color: '#9A5B06', border: '1px solid #F5B95F', fontSize: '11px' }}
                      >
                        {t}
                      </span>
                    ))
                  ) : (
                    <span className="fst-italic fw-normal" style={{ color: 'var(--wms-secondary, #574F46)' }}>Chưa gắn thẻ</span>
                  )}
                </div>
              </div>
            </InfoRow>

            {/* UC-75: Lịch sử tương tác */}
            <div className="pt-3 border-top" style={{ borderColor: 'var(--wms-border, #C8B9A6)' }}>
              <div className="d-flex align-items-center gap-1 fw-bold mb-2" style={{ color: 'var(--wms-text-primary, #141210)' }}>
                <Icon name="clock-history" style={{ color: 'var(--wms-accent, #8A6A46)' }} />
                Lịch sử tương tác
              </div>

              {loadingHistory ? (
                <Stack gap={2}>
                  <SkeletonBlock height="52px" borderRadius="8px" />
                  <SkeletonBlock height="52px" borderRadius="8px" />
                </Stack>
              ) : interactionHistory.length === 0 ? (
                <div className="fst-italic" style={{ color: 'var(--wms-secondary, #574F46)' }}>Chưa có phiên chat trước đây</div>
              ) : (
                <ListGroup className="overflow-auto" style={{ maxHeight: 180, border: '1px solid var(--wms-border, #C8B9A6)', borderRadius: '6px' }}>
                  {interactionHistory.map((h) => (
                    <ListGroup.Item key={h.conversationId} style={{ backgroundColor: 'var(--wms-bg-subtle, #F3EDE4)', borderColor: 'var(--wms-border, #C8B9A6)' }}>
                      <div className="d-flex justify-content-between small" style={{ color: 'var(--wms-secondary, #574F46)' }}>
                        <span>Trực bởi: <strong>{h.assignedSeller?.fullName || 'Hệ thống'}</strong></span>
                        <span>{new Date(h.lastMessageAt || h.createdAt).toLocaleDateString('vi-VN')}</span>
                      </div>
                      <div className="mt-1 fst-italic text-truncate" style={{ color: 'var(--wms-text-body, #26221E)' }}>
                        "{h.lastMessagePreview || 'Không có tin nhắn'}"
                      </div>
                    </ListGroup.Item>
                  ))}
                </ListGroup>
              )}
            </div>
          </Stack>
        )}
      </div>
    </div>
  );
};

export default CustomerProfilePanel;
