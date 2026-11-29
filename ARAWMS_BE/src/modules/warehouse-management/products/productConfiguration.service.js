/*
 * File: productConfiguration.service.js
 * Author: Duy Anh
 * Date: 2026-10-22
 * Mô tả: Nghiệp vụ cấu hình sản phẩm (UC-029, UC-031, UC-032, UC-034, UC-035): tạo sản phẩm và SKU, nhập Excel,
 * đổi biến thể và giá, ngừng bán màu, đồng bộ danh mục offline (chống trùng). Dữ liệu vào được kiểm tra ở productConfiguration.validation.js.
 */
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import Product from "../../../models/Product.model.js";
import Sku from "../../../models/Sku.model.js";
import CatalogOperation from "../../../models/CatalogOperation.model.js";
import {
  buildSkuCode,
  normalizeColorKey,
} from "../../../common/utils/productCode.js";
import {
  copyProductMediaUrl,
  removeProductMedia,
} from "../../../common/services/productMediaStorage.js";
import { defectQtyBySku } from "../../../common/services/defectStock.js";
import { publishRealtime } from "../../../common/services/realtime.js";
import {
  parseProductWorkbook,
  findImportConflicts,
  saveImportedProducts,
} from "./productExcelImport.js";
import { requestError } from "../shared/warehouseHttp.js";
import {
  readProductCode,
  parseProductDetails,
  parseProductCatalogInput,
  parseProductVariantInputs,
  parseImportProductPayload,
  assertImportMediaUrl,
  parseSyncOperation,
  assertUpdatableProductFields,
  assertProductId,
  assertColorStatusPayload,
  assertSkuUpdatePayload,
  assertSkuPricePayload,
  assertRequestId,
} from "./productConfiguration.validation.js";

// Tạo lỗi xung đột phiên bản (dữ liệu đã bị người khác sửa) và bộ lọc theo version của tài liệu
const versionConflict = (what = "Sản phẩm") =>
  requestError(`${what} đã được người khác thay đổi`, "VERSION_CONFLICT", 409);
const versionFilterOf = (doc) =>
  doc.version == null ? { $exists: false } : doc.version;

/*
 * Trạng thái sản phẩm. Không còn sản phẩm nháp nữa ("nháp" chỉ là form lưu trên thiết bị
 * trước khi thêm sản phẩm, cùng hàng đợi offline). Sản phẩm được bán ngay từ lúc thêm
 * và mã sản phẩm bị khóa ngay. Trạng thái đi theo các màu: ngừng bán khi mọi màu
 * đều ngừng và bán lại khi có màu được mở lại hoặc thêm mới.
 */

/** Bản nháp được lưu bởi phiên bản cũ (không hoạt động và chưa khóa mã). Vẫn dùng được cho tới khi kích hoạt. */
const isLegacyDraft = (product) => !product.isActive && !product.codeLockedAt;

/** Sản phẩm còn bán khi ít nhất một SKU chưa bị ngừng. */
const hasSellingSku = async (productId, session) =>
  Boolean(
    await Sku.exists({
      productId,
      isDeleted: { $ne: true },
      discontinuedAt: null,
    }).session(session ?? null),
  );

/** Các trường trạng thái sản phẩm phải nhận sau khi màu thay đổi (bản nháp cũ vẫn là nháp). */
const sellingStatusFor = async (product, session) => {
  if (isLegacyDraft(product)) return {};
  const selling = await hasSellingSku(product._id, session);
  return {
    isActive: selling,
    ...(product.codeLockedAt ? {} : { codeLockedAt: new Date() }),
  };
};

/** Từ chối mã sản phẩm đã được sản phẩm khác dùng, kể cả sản phẩm đã xóa mềm.
 * Sản phẩm cũ (trước khi chạy scripts/migrate-product-codes.mjs --apply) vẫn lưu mã ở
 * sampleCode nên cũng kiểm tra trường này. TODO(xóa sampleCode): chỉ kiểm tra productCode sau khi migrate.
 */
export const assertProductCodeFree = async (
  productCode,
  session,
  exceptId = null,
) => {
  const codeTaken = { $or: [{ productCode }, { sampleCode: productCode }] };
  const filter = exceptId
    ? { ...codeTaken, _id: { $ne: exceptId } }
    : codeTaken;
  if (await Product.exists(filter).session(session ?? null)) {
    throw requestError(
      `Mã sản phẩm ${productCode} đã tồn tại`,
      "DUPLICATE_PRODUCT_CODE",
      409,
    );
  }
};

/**
 * UC-032 - Thêm biến thể cho sản phẩm trong transaction của hàm gọi. Mã SKU được sinh một lần theo dạng
 * MÃSP-MÃMÀU-SIZE. Màu/size đã ngừng bán thì được mở lại thay vì tạo mới,
 * để giữ nguyên mã gốc và lịch sử bán hàng.
 * @returns {Promise<Array>} Các SKU được tạo mới và được mở lại.
 */
export const addProductVariants = async (product, variants, session) => {
  // Biến thể mới hoặc mở lại được bán ngay; chỉ bản nháp cũ giữ chúng ở trạng thái chưa hoạt động cho tới khi kích hoạt.
  const skuActive = !isLegacyDraft(product);
  const existing = await Sku.find({
    productId: product._id,
    isDeleted: { $ne: true },
  }).session(session);
  const byKey = new Map(
    existing.map((sku) => [`${normalizeColorKey(sku.color)}:${sku.size}`, sku]),
  );
  const reactivated = [];
  const rows = [];
  for (const variant of variants) {
    const current = byKey.get(variant.key);
    if (current && !current.discontinuedAt) {
      throw requestError(
        `Biến thể ${current.skuCode} đã tồn tại`,
        "DUPLICATE_VARIANT",
        409,
      );
    }
    if (current) {
      reactivated.push(
        await Sku.findOneAndUpdate(
          { _id: current._id },
          {
            $set: { isActive: skuActive, discontinuedAt: null },
            $inc: { version: 1 },
          },
          { new: true, session },
        ),
      );
      continue;
    }
    let skuCode;
    try {
      skuCode = buildSkuCode(product.productCode, variant.color, variant.size, {
        allowLegacyCode: true,
      });
    } catch (error) {
      throw requestError(error.message, "INVALID_VARIANT");
    }
    // Dòng Excel có thể kèm barcode in sẵn và ngưỡng tồn thấp riêng.
    rows.push({
      productId: product._id,
      skuCode,
      skuBarcode: variant.barcode || skuCode,
      styleName: product.productCode,
      color: variant.color,
      size: variant.size,
      retailPrice: variant.retailPrice,
      ...(variant.threshold != null
        ? { safetyStockThreshold: variant.threshold }
        : {}),
      variantKey: `${product._id}:${variant.key}`,
      isActive: skuActive,
    });
  }
  if (rows.length) {
    // SKU đã xóa mềm vẫn giữ mã và barcode trong unique index.
    const codes = rows.map((row) => row.skuCode);
    const barcodes = rows.map((row) => row.skuBarcode);
    const taken = await Sku.findOne({
      $or: [{ skuCode: { $in: codes } }, { skuBarcode: { $in: barcodes } }],
    })
      .select("skuCode skuBarcode")
      .session(session);
    if (taken) {
      const value = codes.includes(taken.skuCode)
        ? `Mã SKU ${taken.skuCode}`
        : `Mã vạch ${taken.skuBarcode}`;
      throw requestError(`${value} đã tồn tại`, "DUPLICATE_SKU_CODE", 409);
    }
  }
  const created = rows.length
    ? await Sku.create(rows, { session, ordered: true })
    : [];
  return [...created, ...reactivated];
};

/* ---------------------------------------------------------------- UC-035 - Nhập dữ liệu qua Excel */

/** UC-035 - Đọc file Excel, báo lỗi dữ liệu và xung đột với DB mà không ghi gì. */
export async function inspectProductWorkbook(buffer) {
  const parsed = await parseProductWorkbook(buffer);
  const errors = [
    ...parsed.errors,
    ...(parsed.products.length
      ? await findImportConflicts(parsed.products)
      : []),
  ];
  const summary = {
    productCount: parsed.products.length,
    variantCount: parsed.products.reduce(
      (count, product) => count + product.variants.length,
      0,
    ),
    products: parsed.products.map(
      ({ stt, productCode, productName, variants }) => ({
        stt,
        productCode,
        productName,
        colors: [...new Set(variants.map(({ color }) => color))],
        variants: variants.map(({ color, size }) => ({ color, size })),
      }),
    ),
    errors,
  };
  return { parsed, summary };
}

/** UC-035 - Từ chối cả file khi có bất kỳ dòng lỗi nào, ngược lại lưu tất cả sản phẩm cùng lúc. */
export async function importProductWorkbook(buffer) {
  const { parsed, summary } = await inspectProductWorkbook(buffer);
  if (summary.errors.length) {
    throw requestError(
      "File Excel có lỗi; chưa import sản phẩm nào",
      "INVALID_EXCEL_DATA",
      400,
      summary,
    );
  }
  await saveImportedProducts(parsed.products);
  return summary;
}

/* ---------------------------------------------------------------- Đồng bộ danh mục offline */

/** Sao chép URL ảnh/video được nhập trước khi mở transaction, để dòng lỗi không để lại file mồ côi. */
async function copyImportMedia(
  payload,
  productCode,
  ownerUserId,
  operationId,
  uploadedAssets,
) {
  const media = {};
  for (const [field, kind, publicIdField] of [
    ["imageUrl", "image", "imagePublicId"],
    ["videoUrl", "video", "videoPublicId"],
  ]) {
    const url = payload[field];
    if (!url) continue;
    assertImportMediaUrl(url);
    let asset;
    try {
      asset = await copyProductMediaUrl(
        url,
        productCode,
        kind,
        `catalog_${ownerUserId}_${operationId}`,
      );
    } catch (error) {
      if ([400, 404, 422].includes(error.http_code || error.status)) {
        throw requestError(
          "Không tải được ảnh/video từ URL trong file Excel",
          "MEDIA_URL_UNAVAILABLE",
          422,
        );
      }
      throw error;
    }
    uploadedAssets.push(asset);
    media[kind === "image" ? "thumbnailUrl" : "videoUrl"] = asset.secure_url;
    media[publicIdField] = asset.public_id;
  }
  // Các ảnh khác nhau còn lại của sản phẩm (mỗi dòng màu trong file nguồn một ảnh) trở thành ảnh phụ.
  const extras = (Array.isArray(payload.imageUrls) ? payload.imageUrls : [])
    .filter((url) => url && url !== payload.imageUrl)
    .slice(0, 10);
  for (const [index, url] of extras.entries()) {
    assertImportMediaUrl(url);
    let asset;
    try {
      asset = await copyProductMediaUrl(
        url,
        productCode,
        "image",
        `catalog_${ownerUserId}_${operationId}_${index + 2}`,
      );
    } catch (error) {
      if ([400, 404, 422].includes(error.http_code || error.status)) {
        throw requestError(
          "Không tải được ảnh/video từ URL trong file Excel",
          "MEDIA_URL_UNAVAILABLE",
          422,
        );
      }
      throw error;
    }
    uploadedAssets.push(asset);
    (media.additionalImageUrls ||= []).push(asset.secure_url);
  }
  return media;
}

// UC-031 - Đồng bộ thao tác cập nhật sản phẩm được gửi từ hàng đợi offline
async function syncUpdateProduct(
  { payload, serverEntityId, baseVersion },
  session,
) {
  assertProductId(serverEntityId);
  const current = await Product.findOne({
    _id: serverEntityId,
    isDeleted: { $ne: true },
  }).session(session);
  if (!current)
    throw requestError("Sản phẩm đã bị xóa", "PRODUCT_NOT_FOUND", 404);
  if (Number(baseVersion) !== (current.version ?? 0)) throw versionConflict();
  assertUpdatableProductFields(payload);
  const details = parseProductDetails({ ...current.toObject(), ...payload });
  const changes = Object.fromEntries(
    ["productName", "category", "description", "basePrice"]
      .filter((key) => key in payload)
      .map((key) => [key, details[key]]),
  );
  // Khi sản phẩm đã được thêm thì mã không bao giờ đổi; chỉ sửa được thông tin chi tiết.
  const requestedCode =
    "productCode" in payload || "sampleCode" in payload
      ? readProductCode(payload)
      : current.productCode;
  if (requestedCode !== current.productCode) {
    throw requestError(
      "Mã sản phẩm không sửa được sau khi đã thêm sản phẩm",
      "PRODUCT_CODE_LOCKED",
      409,
    );
  }
  // `status` bị bỏ qua: việc bán đi theo các màu. Ngoại lệ duy nhất là bản nháp cũ, được client
  // cũ kích hoạt bằng status ACTIVE; khi đó mã bị khóa và các biến thể bắt đầu được bán.
  const activateLegacyDraft =
    payload.status === "ACTIVE" && isLegacyDraft(current);
  if (activateLegacyDraft)
    Object.assign(changes, { isActive: true, codeLockedAt: new Date() });
  else if (current.isActive && !current.codeLockedAt)
    changes.codeLockedAt = new Date();
  const product = await Product.findOneAndUpdate(
    { _id: current._id, version: versionFilterOf(current) },
    { $set: changes, $inc: { version: 1 } },
    { new: true, runValidators: true, session },
  );
  if (!product) throw versionConflict();
  // Các màu đã ngừng vẫn giữ trạng thái ngừng khi bản nháp cũ được kích hoạt.
  if (activateLegacyDraft)
    await Sku.updateMany(
      {
        productId: current._id,
        isDeleted: { $ne: true },
        discontinuedAt: null,
      },
      { $set: { isActive: true } },
      { session },
    );
  return { product };
}

// UC-032 - Đồng bộ thao tác thêm biến thể được gửi từ hàng đợi offline
async function syncAddVariants(
  { payload, serverEntityId, baseVersion },
  session,
) {
  assertProductId(serverEntityId);
  const product = await Product.findOne({
    _id: serverEntityId,
    isDeleted: { $ne: true },
  }).session(session);
  if (!product)
    throw requestError("Sản phẩm đã bị xóa", "PRODUCT_NOT_FOUND", 404);
  if (Number(baseVersion) !== (product.version ?? 0)) throw versionConflict();
  const variants = parseProductVariantInputs(
    payload.variants,
    product.basePrice,
  );
  const skus = await addProductVariants(product, variants, session);
  // Thêm hoặc mở lại biến thể trên sản phẩm đang ngừng bán sẽ làm sản phẩm được bán lại.
  const updated = await Product.findOneAndUpdate(
    { _id: product._id, version: versionFilterOf(product) },
    { $set: await sellingStatusFor(product, session), $inc: { version: 1 } },
    { new: true, session },
  );
  if (!updated) throw versionConflict();
  return { productId: String(product._id), product: updated, skus };
}

/** UC-034 - Ngừng hoặc mở bán lại một màu (tất cả size của màu đó). SKU không bao giờ bị xóa, để hàng hoàn
 * của màu đã ngừng vẫn có thể kiểm và nhập lại kho. */
async function syncSetColorActive(
  { payload, serverEntityId, baseVersion },
  session,
) {
  assertColorStatusPayload(serverEntityId, payload);
  const product = await Product.findOne({
    _id: serverEntityId,
    isDeleted: { $ne: true },
  }).session(session);
  if (!product)
    throw requestError("Sản phẩm đã bị xóa", "PRODUCT_NOT_FOUND", 404);
  if (Number(baseVersion) !== (product.version ?? 0)) throw versionConflict();
  const colorKey = normalizeColorKey(String(payload.color));
  const ids = (
    await Sku.find({ productId: product._id, isDeleted: { $ne: true } })
      .select("color")
      .session(session)
  )
    .filter((sku) => normalizeColorKey(sku.color) === colorKey)
    .map((sku) => sku._id);
  if (!ids.length)
    throw requestError(
      "Không tìm thấy màu này trong sản phẩm",
      "COLOR_NOT_FOUND",
      404,
    );
  const update = payload.isActive
    ? { isActive: !isLegacyDraft(product), discontinuedAt: null }
    : { isActive: false, discontinuedAt: new Date() };
  await Sku.updateMany(
    { _id: { $in: ids } },
    { $set: update, $inc: { version: 1 } },
    { session },
  );
  // Ngừng màu cuối cùng sẽ ngừng bán sản phẩm; mở lại bất kỳ màu nào sẽ bán lại.
  const updatedProduct = await Product.findOneAndUpdate(
    { _id: product._id, version: versionFilterOf(product) },
    { $set: await sellingStatusFor(product, session), $inc: { version: 1 } },
    { new: true, session },
  );
  if (!updatedProduct) throw versionConflict();
  const skus = await Sku.find({ _id: { $in: ids } }).session(session);
  const defectBySku = await defectQtyBySku(ids);
  const stock = skus.reduce(
    (total, sku) => ({
      onHand: total.onHand + (sku.onHandQty || 0),
      reserved: total.reserved + (sku.reservedQty || 0),
      quarantine: total.quarantine + (defectBySku.get(String(sku._id)) || 0),
    }),
    { onHand: 0, reserved: 0, quarantine: 0 },
  );
  return { product: updatedProduct, skus, stock };
}

/** UC-034 - Màu và size là một phần của mã SKU nên chỉ được đổi giá.
 * Muốn đổi màu thì thêm biến thể mới và ngừng màu cũ thay vì sửa. */
async function syncUpdateSku(
  { payload, serverEntityId, baseVersion },
  session,
) {
  assertSkuUpdatePayload(serverEntityId, payload);
  const current = await Sku.findOne({
    _id: payload.skuId,
    productId: serverEntityId,
    isDeleted: { $ne: true },
  }).session(session);
  if (!current) throw requestError("SKU đã bị xóa", "SKU_NOT_FOUND", 404);
  if (Number(baseVersion) !== (current.version ?? 0))
    throw versionConflict("SKU");
  const colorChanged =
    "color" in payload &&
    normalizeColorKey(String(payload.color ?? "")) !==
      normalizeColorKey(current.color);
  const sizeChanged =
    "size" in payload &&
    String(payload.size ?? "").toUpperCase() !== current.size;
  if (colorChanged || sizeChanged) {
    throw requestError(
      "Không sửa được màu hoặc size của SKU; hãy thêm biến thể mới và ngừng bán biến thể cũ",
      "SKU_ATTRIBUTE_IMMUTABLE",
      400,
    );
  }
  const retailPrice = Number(payload.retailPrice ?? current.retailPrice);
  if (
    payload.retailPrice === "" ||
    !Number.isFinite(retailPrice) ||
    retailPrice < 0
  ) {
    throw requestError("Giá SKU không hợp lệ", "INVALID_SKU_PRICE");
  }
  const sku = await Sku.findOneAndUpdate(
    { _id: current._id, version: versionFilterOf(current) },
    { $set: { retailPrice }, $inc: { version: 1 } },
    { new: true, runValidators: true, session },
  );
  if (!sku) throw versionConflict("SKU");
  return { sku };
}

/** Thao tác chỉ đổi giá kiểu cũ do client phiên bản cũ đưa vào hàng đợi. */
async function syncUpdateSkuPrice(
  { payload, serverEntityId, baseVersion },
  session,
) {
  assertSkuPricePayload(serverEntityId, payload);
  const current = await Sku.findOne({
    _id: payload.skuId,
    productId: serverEntityId,
    isDeleted: { $ne: true },
  }).session(session);
  if (!current) throw requestError("SKU đã bị xóa", "SKU_NOT_FOUND", 404);
  if (Number(baseVersion) !== (current.version ?? 0))
    throw versionConflict("SKU");
  const sku = await Sku.findOneAndUpdate(
    { _id: current._id, version: versionFilterOf(current) },
    {
      $set: { retailPrice: Number(payload.retailPrice) },
      $inc: { version: 1 },
    },
    { new: true, runValidators: true, session },
  );
  if (!sku) throw versionConflict("SKU");
  return { sku };
}

/**
 * Áp dụng một thao tác bất biến (gắn với tài khoản) và lưu kết quả phát lại cùng lúc với thao tác ghi danh mục.
 * Lặp lại mã thao tác sẽ trả kết quả đã lưu; dùng lại mã cho nội dung khác sẽ bị từ chối.
 * @returns {Promise<{ result: object, status: number }>}
 */
export async function syncCatalogOperation(body, user) {
  const operation = parseSyncOperation(body);
  const { operationId, operationType, payload, serverEntityId, baseVersion } =
    operation;
  const ownerUserId = user._id;
  const payloadHash = createHash("sha256")
    .update(
      JSON.stringify({ operationType, payload, serverEntityId, baseVersion }),
    )
    .digest("hex");
  // Trả lại kết quả đã lưu nếu thao tác này đã được áp dụng trước đó
  const replay = async () => {
    const saved = await CatalogOperation.findOne({
      ownerUserId,
      operationId,
    }).lean();
    if (!saved) return null;
    if (saved.payloadHash !== payloadHash)
      throw requestError(
        "Mã thao tác đã dùng cho nội dung khác",
        "OPERATION_PAYLOAD_CONFLICT",
        409,
      );
    return { result: saved.result, status: 200 };
  };
  let session;
  const uploadedAssets = [];
  let committed = false;
  try {
    const previous = await replay();
    if (previous) return previous;
    let createInput;
    let importMedia = {};
    if (operationType === "CREATE") {
      const catalog = parseProductCatalogInput(payload);
      createInput = {
        catalog,
        variants: parseProductVariantInputs(
          payload.variants,
          catalog.basePrice,
        ),
      };
      await assertProductCodeFree(catalog.productCode);
    }
    if (operationType === "IMPORT_PRODUCT") {
      createInput = parseImportProductPayload(payload);
      await assertProductCodeFree(createInput.catalog.productCode);
      importMedia = await copyImportMedia(
        payload,
        createInput.catalog.productCode,
        ownerUserId,
        operationId,
        uploadedAssets,
      );
    }
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      if (operationType === "CREATE") {
        // Sản phẩm được bán ngay từ lúc thêm và mã sản phẩm bị khóa ngay.
        const [product] = await Product.create(
          [
            {
              ...createInput.catalog,
              isActive: true,
              codeLockedAt: new Date(),
            },
          ],
          { session },
        );
        result = {
          product,
          skus: await addProductVariants(
            product,
            createInput.variants,
            session,
          ),
        };
      } else if (operationType === "IMPORT_PRODUCT") {
        const [product] = await Product.create(
          [
            {
              ...createInput.catalog,
              ...importMedia,
              codeLockedAt: new Date(),
            },
          ],
          { session },
        );
        result = {
          product,
          skus: await addProductVariants(
            product,
            createInput.variants,
            session,
          ),
          rows: payload.rows || [],
        };
      } else if (operationType === "UPDATE_PRODUCT")
        result = await syncUpdateProduct(operation, session);
      else if (operationType === "ADD_VARIANTS")
        result = await syncAddVariants(operation, session);
      else if (operationType === "SET_COLOR_ACTIVE")
        result = await syncSetColorActive(operation, session);
      else if (operationType === "UPDATE_SKU")
        result = await syncUpdateSku(operation, session);
      else result = await syncUpdateSkuPrice(operation, session);
      // Lưu dạng JSON công khai để lần phát lại có cùng id và trường như response đầu tiên.
      result = JSON.parse(JSON.stringify(result));
      await CatalogOperation.create(
        [{ ownerUserId, operationId, payloadHash, result }],
        { session },
      );
    });
    committed = true;
    if (
      operationType === "UPDATE_PRODUCT" &&
      Object.hasOwn(payload, "description")
    ) {
      publishRealtime("catalog:product-updated", {
        productId: String(result.product._id),
        description: result.product.description,
        version: result.product.version,
        changedFields: ["description"],
      });
    }
    return {
      result,
      status: ["CREATE", "IMPORT_PRODUCT"].includes(operationType) ? 201 : 200,
    };
  } catch (error) {
    if (error.code === 11000) {
      const previous = await replay();
      if (previous) return previous;
    }
    // Các lần thử lại song song có thể dùng chung public ID Cloudinary cố định; không xóa file của chúng.
    if (!committed && uploadedAssets.length && error.code !== 11000)
      await removeProductMedia(uploadedAssets);
    throw error;
  } finally {
    if (session) await session.endSession();
  }
}

/* ---------------------------------------------------------------- Các API sản phẩm trực tuyến */

const productWithSkus = async (product) => ({
  product,
  skus: await Sku.find({ productId: product._id, isDeleted: { $ne: true } }),
});

/** UC-029 - Thêm sản phẩm: tạo sản phẩm và các SKU trong một lần (nguyên tử); requestId giúp gửi lại không bị trùng.
 * @returns {Promise<{ product, skus, created: boolean }>} */
export async function createConfiguredProduct(body) {
  const requestId = String(body?.requestId || "");
  assertRequestId(requestId);
  const existing = await Product.findOne({ configurationRequestId: requestId });
  if (existing) return { ...(await productWithSkus(existing)), created: false };
  let session;
  try {
    const catalog = parseProductCatalogInput(body);
    const variants = parseProductVariantInputs(
      body.variants,
      catalog.basePrice,
    );
    await assertProductCodeFree(catalog.productCode);
    session = await mongoose.startSession();
    let product;
    let skus;
    await session.withTransaction(async () => {
      [product] = await Product.create(
        [
          {
            ...catalog,
            configurationRequestId: requestId,
            isActive: true,
            codeLockedAt: new Date(),
          },
        ],
        { session },
      );
      skus = await addProductVariants(product, variants, session);
    });
    return { product, skus, created: true };
  } catch (error) {
    if (error.code === 11000) {
      const created = await Product.findOne({
        configurationRequestId: requestId,
      });
      if (created)
        return { ...(await productWithSkus(created)), created: false };
    }
    throw error;
  } finally {
    if (session) await session.endSession();
  }
}

/**
 * SKU đã ngừng bán nhưng vẫn còn hàng thật trong kho (ví dụ hàng hoàn nhập lại), để chủ cửa hàng
 * mở bán lại hoặc xả hàng. Tính lúc đọc nên không bao giờ bị cũ.
 */
export async function listDiscontinuedStock() {
  const stopped = await Sku.find({
    isActive: false,
    discontinuedAt: { $ne: null },
    isDeleted: { $ne: true },
  })
    .populate("productId", "productCode productName")
    .sort({ skuCode: 1 })
    .lean();
  // Hàng lỗi được đếm theo từng sản phẩm (ProductUnit), không lưu trên SKU.
  const defectBySku = await defectQtyBySku(stopped.map((sku) => sku._id));
  const skus = stopped.filter(
    (sku) =>
      sku.onHandQty > 0 ||
      sku.reservedQty > 0 ||
      defectBySku.get(String(sku._id)),
  );
  return {
    items: skus.map((sku) => ({
      skuId: String(sku._id),
      skuCode: sku.skuCode,
      color: sku.color,
      size: sku.size,
      productId: String(sku.productId?._id || sku.productId),
      productCode: sku.productId?.productCode || "",
      productName: sku.productId?.productName || "",
      onHandQty: sku.onHandQty || 0,
      reservedQty: sku.reservedQty || 0,
      defectQty: defectBySku.get(String(sku._id)) || 0,
      discontinuedAt: sku.discontinuedAt,
    })),
  };
}

/** UC-030 - Lấy một sản phẩm và tất cả biến thể đang hoạt động để chỉnh sửa và nhận hàng. */
export async function getProductConfiguration(productId) {
  assertProductId(productId);
  const product = await Product.findOne({
    _id: productId,
    isDeleted: { $ne: true },
  });
  if (!product)
    throw requestError("Không tìm thấy sản phẩm", "PRODUCT_NOT_FOUND", 404);
  const skus = await Sku.find({
    productId: product._id,
    isDeleted: { $ne: true },
  }).sort({ color: 1, size: 1 });
  return { product, skus };
}

/** UC-031 - Cập nhật thông tin sản phẩm. Mã không đổi sau khi thêm và việc bán đi theo các màu,
 * nên không lấy mã hay trạng thái từ body. */
export async function updateProductDetails(productId, body) {
  assertProductId(productId);
  const catalog = parseProductDetails(body);
  const session = await mongoose.startSession();
  try {
    let product;
    await session.withTransaction(async () => {
      const current = await Product.findOne({
        _id: productId,
        isDeleted: { $ne: true },
      }).session(session);
      if (!current)
        throw requestError("Không tìm thấy sản phẩm", "PRODUCT_NOT_FOUND", 404);
      if (
        readProductCode({
          productCode: body?.productCode ?? current.productCode,
        }) !== current.productCode
      ) {
        throw requestError(
          "Mã sản phẩm không sửa được sau khi đã thêm sản phẩm",
          "PRODUCT_CODE_LOCKED",
          409,
        );
      }
      product = await Product.findOneAndUpdate(
        { _id: productId, isDeleted: { $ne: true } },
        { $set: catalog, $inc: { version: 1 } },
        { new: true, runValidators: true, session },
      );
    });
    if (Object.hasOwn(body || {}, "description"))
      publishRealtime("catalog:product-updated", {
        productId: String(product._id),
        description: product.description,
        version: product.version,
        changedFields: ["description"],
      });
    return { product };
  } finally {
    await session.endSession();
  }
}

/** UC-032 - Thêm biến thể, từ chối các cặp màu và size đã tồn tại. */
export async function addVariants(productId, body) {
  assertProductId(productId);
  const session = await mongoose.startSession();
  try {
    let skus;
    await session.withTransaction(async () => {
      const product = await Product.findOne({
        _id: productId,
        isDeleted: { $ne: true },
      }).session(session);
      if (!product)
        throw requestError("Không tìm thấy sản phẩm", "PRODUCT_NOT_FOUND", 404);
      const variants = parseProductVariantInputs(
        body?.variants,
        product.basePrice,
      );
      skus = await addProductVariants(product, variants, session);
      await Product.updateOne(
        { _id: product._id },
        {
          $set: await sellingStatusFor(product, session),
          $inc: { version: 1 },
        },
        { session },
      );
    });
    return { skus };
  } finally {
    await session.endSession();
  }
}

/** UC-034 - Cập nhật giá của một SKU thuộc sản phẩm đã chọn. */
export async function updateSkuPrice(productId, skuId, retailPrice) {
  const sku = await Sku.findOneAndUpdate(
    { _id: skuId, productId, isDeleted: { $ne: true } },
    { $set: { retailPrice: Number(retailPrice) }, $inc: { version: 1 } },
    { new: true, runValidators: true },
  );
  if (!sku) throw requestError("Không tìm thấy SKU", "SKU_NOT_FOUND", 404);
  return { sku };
}
