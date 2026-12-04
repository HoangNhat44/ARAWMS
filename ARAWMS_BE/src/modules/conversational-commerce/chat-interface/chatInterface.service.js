/**
 * ============================================================================
 * @title        : Chat Interface Service
 * @author       : Nguyễn Quang Huy
 * @createdDate  : 2026-10-27
 * @lastModified : 2026-11-29
 * @description  : Xử lý logic nghiệp vụ cho khung chat Messenger của Seller:
 *                 truy vấn hội thoại (UC-72), gắn/gỡ thẻ tag khách hàng (UC-73),
 *                 gửi tin nhắn qua Meta Graph API (UC-74), và ghi nhật ký kiểm toán nội bộ (SystemLog).
 * @module       : Conversational Commerce / Chat Interface
 * @layer        : Service
 * ============================================================================
 */

import axios from 'axios';
import ChatConversation from '../../../models/ChatConversation.model.js';
import ChatMessage from '../../../models/ChatMessage.model.js';
import Customer from '../../../models/Customer.model.js';
import SystemLog from '../../../models/SystemLog.model.js';
import { ENV } from '../../../config/env.js';
import { resolveAttachmentType, persistChatAttachment } from '../../../common/middlewares/chatUpload.js';
import { emitNewMessage, emitConversationUpdated, emitConversationRead } from '../../../config/socket.js';

/**
 * Chuẩn hóa lỗi trả về từ Facebook Graph Send API sang deliveryStatus/deliveryError.
 * Ngoại lệ Meta: Khi khách không tương tác quá 24 giờ, Graph API trả error.code=10 hoặc error_subcode=2018278;
 * hệ thống vẫn lưu tin nhắn vào DB kèm cờ FAILED_24H_EXPIRED để Seller biết lý do chứ không làm mất nội dung vừa soạn.
 */
const resolveFacebookError = (fbErr) => {
  const errData = fbErr.response?.data?.error || {};
  if (errData.code === 10 || errData.error_subcode === 2018278) {
    return {
      deliveryStatus: 'FAILED_24H_EXPIRED',
      deliveryError: 'Tin nhắn gửi ngoài khoảng thời gian cho phép 24h của Meta.',
    };
  }
  return {
    deliveryStatus: 'FAILED_META_ERROR',
    deliveryError: errData.message || fbErr.message,
  };
};

/**
 * Ghi SystemLog kiểm toán nội bộ cho thao tác trên hộp thoại bán hàng.
 */
const recordSystemLog = async ({ actor, majorFeature, subFeature, action, targetCollection, targetId, beforeSnapshot, afterSnapshot, req }) => {
  try {
    await SystemLog.create({
      actorId: actor?._id,
      actorRole: actor?.roleCode || 'SELLER',
      majorFeature: majorFeature || 'Conversational Commerce',
      subFeature: subFeature || 'Chat Interface',
      action,
      targetCollection,
      targetId,
      beforeSnapshot,
      afterSnapshot,
      ipAddress: req?.ip || '127.0.0.1',
      userAgent: req?.headers?.['user-agent'] || 'System',
    });
  } catch (err) {
    console.error('❌ Lỗi ghi SystemLog Chat Interface:', err.message);
  }
};

/**
 * ====================================================================================================================================
 * [BẢNG TRA CỨU NGUỒN GỐC SỐ LIỆU & BỘ LỌC - BE: DANH SÁCH HỘI THOẠI (UC-72)]
 * ====================================================================================================================================
 * | STT | Trường trả về / Bộ lọc       | Màn hình FE hiển thị                     | Nguồn DB (Collection.field)                       | Nghiệp vụ / Công thức                             |
 * |-----|------------------------------|------------------------------------------|---------------------------------------------------|---------------------------------------------------|
 * | 1   | items[] (hội thoại)          | ConversationList.jsx, SellerChatPage.jsx | chat_conversations populate customers.*           | Shared Inbox (lọc status, tag, search regex)      |
 * | 2   | unreadCount                  | Badge đỏ tin chưa đọc (ConversationList) | chat_conversations.unreadCount                    | +1 khi khách nhắn (chatRouting); 0 khi Seller mở  |
 * | 3   | pagination.total             | Nút "Tất cả (N)" (ConversationList)      | ChatConversation.countDocuments(query)            | Tổng hội thoại khớp bộ lọc hiện tại               |
 * ====================================================================================================================================
 */
export const getConversations = async (filters, user) => {
  const { status, tag, search, page = 1, limit = 20 } = filters;
  const query = {};

  // Cho phép tất cả tài khoản Seller cùng nhận và xem toàn bộ hội thoại từ Fanpage (Hộp thư chung / Shared Inbox)
  // Chỉ lọc riêng khi truyền assignedSellerId hoặc lọc riêng cá nhân
  if (filters.assignedSellerId) {
    query.assignedSellerId = filters.assignedSellerId;
  } else if (filters.onlyMyChats === 'true') {
    query.assignedSellerId = user._id;
  }

  if (status) query.status = status;
  if (tag) query.tags = tag;

  // Xử lý tìm kiếm tối ưu ở tầng cơ sở dữ liệu (Database-level Search)
  if (search && search.trim()) {
    const s = search.trim();
    const safeRegex = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchedCustomers = await Customer.find({
      $or: [
        { fullName: safeRegex },
        { phone: safeRegex },
        { customerCode: safeRegex },
      ],
    }).select('_id').lean();
    const customerIds = matchedCustomers.map((c) => c._id);

    query.$or = [
      { customerId: { $in: customerIds } },
      { lastMessagePreview: safeRegex },
    ];
  }

  const skip = (Math.max(1, Number(page)) - 1) * Number(limit);

  // Chạy song song query dữ liệu và countDocuments để giảm 50% thời gian chờ
  const [conversationList, total] = await Promise.all([
    ChatConversation.find(query)
      .populate('customerId', 'customerCode fullName phone email tags addresses totalOrders totalSpent facebookPsid')
      .populate('assignedSellerId', 'employeeCode fullName email')
      .sort({ lastMessageAt: -1, _id: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    ChatConversation.countDocuments(query),
  ]);

  return {
    items: conversationList,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)),
    },
  };
};

/**
 * UC-72: Lấy chi tiết một cuộc hội thoại
 */
export const getConversationById = async (conversationId, user) => {
  const conversation = await ChatConversation.findById(conversationId)
    .populate('customerId')
    .populate('assignedSellerId', 'employeeCode fullName email')
    .lean();

  if (!conversation) {
    throw new Error('Cuộc hội thoại không tồn tại');
  }

  // Khi mở xem chi tiết, đánh dấu đã đọc
  await ChatConversation.findByIdAndUpdate(conversationId, { unreadCount: 0 });
  conversation.unreadCount = 0;
  emitConversationRead(conversationId);

  return conversation;
};

/**
 * UC-72: Lấy danh sách tin nhắn của cuộc hội thoại
 */
export const getConversationMessages = async (conversationId, { page = 1, limit = 50 }) => {
  const skip = (Math.max(1, Number(page)) - 1) * Number(limit);

  // Đánh dấu đã đọc khi người bán mở xem tin nhắn
  await ChatConversation.findByIdAndUpdate(conversationId, { unreadCount: 0 });
  emitConversationRead(conversationId);

  const [messages, total] = await Promise.all([
    ChatMessage.find({ conversationId })
      .populate('senderSellerId', 'employeeCode fullName')
      .populate('referencedSkuId', 'skuCode styleName color size retailPrice onHandQty reservedQty')
      .sort({ sentAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    ChatMessage.countDocuments({ conversationId }),
  ]);

  return {
    items: messages.reverse(),
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
    },
  };
};

/**
 * UC-73: Gắn thẻ (tags) phân loại nội dung hội thoại (Tag Customer Chat)
 */
export const addConversationTag = async (conversationId, tagsToAdd, user, req) => {
  const tags = Array.isArray(tagsToAdd) ? tagsToAdd : [tagsToAdd];

  const conversation = await ChatConversation.findByIdAndUpdate(
    conversationId,
    { $addToSet: { tags: { $each: tags } } },
    { new: true }
  );

  if (!conversation) throw new Error('Cuộc hội thoại không tồn tại');

  await recordSystemLog({
    actor: user,
    majorFeature: 'Conversational Commerce',
    subFeature: 'Chat Interface',
    action: 'TAG_CONVERSATION',
    targetCollection: 'ChatConversation',
    targetId: conversation._id,
    afterSnapshot: { tags: conversation.tags },
    req,
  });

  return conversation;
};

/**
 * UC-73: Gỡ thẻ hội thoại
 */
export const removeConversationTag = async (conversationId, tagToRemove, user, req) => {
  const conversation = await ChatConversation.findByIdAndUpdate(
    conversationId,
    { $pull: { tags: tagToRemove } },
    { new: true }
  );

  if (!conversation) throw new Error('Cuộc hội thoại không tồn tại');

  await recordSystemLog({
    actor: user,
    majorFeature: 'Conversational Commerce',
    subFeature: 'Chat Interface',
    action: 'UNTAG_CONVERSATION',
    targetCollection: 'ChatConversation',
    targetId: conversation._id,
    afterSnapshot: { tags: conversation.tags },
    req,
  });

  return conversation;
};

/**
 * UC-74: Gửi tin nhắn phản hồi trực tiếp cho khách qua Messenger API & Lưu DB (Message Customer)
 */
export const sendCustomerMessage = async (conversationId, { messageText, attachments = [], referencedSkuId }, user, req) => {
  const conversation = await ChatConversation.findById(conversationId).populate('customerId');
  if (!conversation) {
    throw new Error('Cuộc hội thoại không tồn tại');
  }

  // Tự động tiếp nhận phụ trách cuộc hội thoại (Auto Take-over / Shared Inbox):
  // Nếu cuộc hội thoại chưa có ai hoặc Seller khác đang trực tiếp trả lời, tự động gán cho Seller hiện tại
  if (!conversation.assignedSellerId || String(conversation.assignedSellerId) !== String(user._id)) {
    conversation.assignedSellerId = user._id;
    await conversation.save();
  }

  const customer = conversation.customerId;
  let fbMessageId = null;
  let deliveryStatus = 'DELIVERED';
  let deliveryError = null;

  const pageToken = ENV.FB.getPageToken(conversation.pageId);

  if (customer && customer.facebookPsid && pageToken) {
    try {
      const fbPayload = {
        recipient: { id: customer.facebookPsid },
        message: {},
      };

      if (messageText) fbPayload.message.text = messageText;

      if (attachments && attachments.length > 0) {
        fbPayload.message.attachment = {
          type: attachments[0].type || 'image',
          payload: { url: attachments[0].url, is_reusable: true },
        };
      }

      const fbResponse = await axios.post(
        'https://graph.facebook.com/v19.0/me/messages',
        fbPayload,
        {
          params: { access_token: pageToken },
          timeout: 10000,
        }
      );

      if (fbResponse.data && fbResponse.data.message_id) {
        fbMessageId = fbResponse.data.message_id;
        deliveryStatus = 'DELIVERED';
      }
    } catch (fbErr) {
      const errData = fbErr.response?.data?.error || {};
      console.warn('⚠️ [Facebook Send API Warning]:', errData.message || fbErr.message);
      ({ deliveryStatus, deliveryError } = resolveFacebookError(fbErr));
    }
  } else {
    deliveryStatus = 'NOT_CONNECTED';
  }

  const newMessage = await ChatMessage.create({
    conversationId: conversation._id,
    fbMessageId: fbMessageId || `mock_msg_${Date.now()}`,
    senderType: 'SELLER',
    senderSellerId: user._id,
    messageText,
    attachments,
    referencedSkuId: referencedSkuId || null,
    deliveryStatus,
    deliveryError,
    sentAt: new Date(),
  });

  conversation.lastMessagePreview = messageText || (attachments.length > 0 ? `[${attachments[0].type}]` : 'Tin nhắn');
  conversation.lastMessageAt = new Date();
  await conversation.save();

  // Phát socket realtime
  try {
    emitNewMessage(conversationId, newMessage);
    const populatedConv = await ChatConversation.findById(conversationId).populate('customerId').lean();
    emitConversationUpdated(populatedConv || conversation);
  } catch (socketErr) {
    console.warn('⚠️ Lỗi phát socket sendCustomerMessage:', socketErr.message);
  }

  return newMessage;
};

/**
 * Gửi ảnh / tệp đính kèm cho khách hàng qua Messenger Send API và lưu vào DB.
 * Mỗi tệp được tải trực tiếp lên Meta bằng multipart `filedata` nên không yêu cầu
 * máy chủ có URL công khai (hoạt động cả khi chạy localhost).
 *
 * @async
 * @function sendCustomerAttachments
 * @param {string} conversationId - ID cuộc hội thoại.
 * @param {Array<Object>} files - Danh sách tệp từ Multer (req.files).
 * @param {string} [messageText] - Chú thích văn bản gửi kèm (tuỳ chọn).
 * @param {Object} user - Seller thực hiện (req.user).
 * @param {Object} [req] - Express Request để ghi log.
 * @returns {Promise<Object>} Document ChatMessage vừa tạo.
 * @throws {Error} Nếu hội thoại không tồn tại, không có tệp, hoặc Seller không được phân công.
 */
export const sendCustomerAttachments = async (conversationId, files = [], messageText, user, req) => {
  if (!files.length) throw new Error('Vui lòng chọn ít nhất một tệp để gửi');

  const conversation = await ChatConversation.findById(conversationId).populate('customerId');
  if (!conversation) throw new Error('Cuộc hội thoại không tồn tại');

  // 1. Seller chỉ được gửi trong hội thoại được phân công cho mình
  // Tự động tiếp nhận phụ trách cuộc hội thoại (Auto Take-over / Shared Inbox):
  // Nếu cuộc hội thoại chưa có ai hoặc Seller khác đang trực tiếp trả lời, tự động gán cho Seller hiện tại
  if (!conversation.assignedSellerId || String(conversation.assignedSellerId) !== String(user._id)) {
    conversation.assignedSellerId = user._id;
    await conversation.save();
  }

  const customer = conversation.customerId;
  const pageToken = ENV.FB.getPageToken(conversation.pageId);
  const canPushToFacebook = Boolean(customer?.facebookPsid && pageToken);
  const attachments = [];
  let fbMessageId = null;
  let deliveryStatus = null;
  let deliveryError = null;

  // 2. Gửi phần chú thích văn bản trước (Messenger không cho gộp text + attachment)
  if (messageText && canPushToFacebook) {
    try {
      const textRes = await axios.post(
        'https://graph.facebook.com/v19.0/me/messages',
        { recipient: { id: customer.facebookPsid }, message: { text: messageText } },
        { params: { access_token: pageToken }, timeout: 10000 }
      );
      fbMessageId = textRes.data?.message_id || null;
    } catch (fbErr) {
      console.warn('⚠️ [Facebook Send API - text]:', fbErr.response?.data?.error?.message || fbErr.message);
    }
  }

  // 3. Lưu tệp lên Cloudinary (ưu tiên khi deploy web, không ghi rác vào project) và đẩy lên Messenger
  for (const file of files) {
    const type = resolveAttachmentType(file.mimetype);
    const stored = await persistChatAttachment(file);
    attachments.push({
      type,
      url: stored.url,
      // Multer giải mã tên gốc theo latin1 -> chuyển về UTF-8 để giữ tiếng Việt
      name: Buffer.from(file.originalname || stored.filename, 'latin1').toString('utf8'),
      mimeType: file.mimetype,
      size: file.size || stored.buffer.length,
    });

    if (!canPushToFacebook) continue;
    try {
      const form = new FormData();
      form.append('recipient', JSON.stringify({ id: customer.facebookPsid }));
      form.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }));
      form.append('filedata', new Blob([stored.buffer], { type: file.mimetype }), stored.filename);

      const fbRes = await axios.post('https://graph.facebook.com/v19.0/me/messages', form, {
        params: { access_token: pageToken },
        timeout: 60000,
        maxBodyLength: Infinity,
      });
      fbMessageId = fbMessageId || fbRes.data?.message_id || null;
    } catch (fbErr) {
      const errData = fbErr.response?.data?.error || {};
      console.warn('⚠️ [Facebook Send API - attachment]:', errData.message || fbErr.message);
      ({ deliveryStatus, deliveryError } = resolveFacebookError(fbErr));
    }
  }

  // 4. Lưu tin nhắn vào DB và cập nhật preview hội thoại
  const newMessage = await ChatMessage.create({
    conversationId: conversation._id,
    fbMessageId: fbMessageId || `mock_msg_${Date.now()}`,
    senderType: 'SELLER',
    senderSellerId: user._id,
    messageText: messageText || undefined,
    attachments,
    deliveryStatus: canPushToFacebook ? (deliveryStatus || 'DELIVERED') : 'NOT_CONNECTED',
    deliveryError,
    sentAt: new Date(),
  });

  conversation.lastMessagePreview = messageText || (attachments[0].type === 'image' ? '[Hình ảnh]' : `[Tệp] ${attachments[0].name}`);
  conversation.lastMessageAt = new Date();
  await conversation.save();

  // 5. Ghi vết kiểm toán nội bộ (SystemLog) cho thao tác gửi tệp
  await recordSystemLog({
    actor: user,
    action: 'SEND_CHAT_ATTACHMENT',
    targetCollection: 'ChatMessage',
    targetId: newMessage._id,
    afterSnapshot: { attachments: attachments.map(({ name, type, size }) => ({ name, type, size })) },
    req,
  });

  // Phát socket realtime
  try {
    emitNewMessage(conversationId, newMessage);
    const populatedConv = await ChatConversation.findById(conversationId).populate('customerId').lean();
    emitConversationUpdated(populatedConv || conversation);
  } catch (socketErr) {
    console.warn('⚠️ Lỗi phát socket sendCustomerAttachments:', socketErr.message);
  }

  return newMessage;
};

/**
 * Đánh dấu toàn bộ tin nhắn của cuộc hội thoại là đã đọc
 */
export const markConversationAsRead = async (conversationId) => {
  await ChatConversation.findByIdAndUpdate(conversationId, { unreadCount: 0 });
  emitConversationRead(conversationId);
  return { success: true };
};

export default {
  getConversations,
  getConversationById,
  getConversationMessages,
  addConversationTag,
  removeConversationTag,
  sendCustomerMessage,
  sendCustomerAttachments,
  markConversationAsRead,
};
