/*
 * File: layout.service.js
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: UC-022, UC-023, UC-024 - Kiểm tra hợp lệ, quản lý phiên bản và công bố sơ đồ kho dùng chung
 * (kho nguyên phụ liệu, kho thành phẩm và kho hàng lỗi).
 * UC-023, UC-024 - [QUẢN LÝ KHU KHO] Quản lý thêm khu (UC-023),
 * sửa và xóa khu (UC-024) trong bản nháp; mỗi khu tự lưu loại kho (warehouseType) và các quy tắc sức chứa,
 * loại kho của ô kệ đều đi theo khu.
 */
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import WarehouseLayout from "../../../models/WarehouseLayout.model.js";
import WarehouseLocation from "../../../models/WarehouseLocation.model.js";
import User from "../../../models/User.model.js";
import WarehouseBarcodeHistory from "../../../models/WarehouseBarcodeHistory.model.js";
import ProductUnit from "../../../models/ProductUnit.js";
import FabricRoll from "../../../models/FabricRoll.model.js";
import MaterialStockLot from "../../../models/MaterialStockLot.model.js";
import PutawayAllocation from "../../../models/PutawayAllocation.model.js";
import SystemLog from "../../../models/SystemLog.model.js";
import Sku from "../../../models/Sku.model.js";
import {
  isValidMaterialUnit,
  normalizeMaterialUnit,
} from "../../../common/constants/materialUnits.js";

// Các hàm tiện ích: chuyển id thành chuỗi, ném lỗi nghiệp vụ kèm status
const id = (value) => String(value || "");
const fail = (code, message, status = 409) => {
  throw Object.assign(new Error(message), { code, status });
};
// Chụp lại (snapshot) dữ liệu sơ đồ để lưu lịch sử và so sánh
const snap = (value) => {
  const data = JSON.parse(
    JSON.stringify(
      value || { zones: [], racks: [], bins: [], nearFullThreshold: 0.8 },
    ),
  );
  return {
    ...data,
    // UC-022 - [QUẢN LÝ KHU KHO] Khu chưa lưu loại kho thì điền loại kho mặc định (A: nguyên phụ liệu, còn lại: thành phẩm)
    zones: (data.zones || []).map(({ x, y, width, height, ...zone }) => ({
      ...zone,
      warehouseType: zoneWarehouseType(zone),
    })),
    racks: (data.racks || []).map(({ x, y, orientation, ...rack }) => rack),
  };
};
// Chuẩn hóa dữ liệu sơ đồ trả về cho giao diện
const presentLayout = (value) => {
  const layout = value?.toObject ? value.toObject() : value;
  return (
    layout && {
      ...layout,
      active: snap(layout.active),
      draft: layout.draft ? snap(layout.draft) : null,
    }
  );
};

const codePattern = /^[A-Z0-9_-]{1,32}$/;

/* ---------- UC-023, UC-024 - [QUẢN LÝ KHU KHO] Xác định loại kho theo khu ---------- */
// Một khu thuộc một trong ba kho: nguyên phụ liệu, thành phẩm hoặc hàng lỗi (cách ly).
const ZONE_WAREHOUSE_TYPES = ["RAW_MATERIAL", "FINISHED_GOODS", "DEFECT_QUARANTINE"];
/**
 * UC-022, UC-023, UC-024 - [QUẢN LÝ KHU KHO] Loại kho của một khu. Khu có lưu warehouseType thì dùng giá trị đó; khu chưa lưu thì
 * khu "A" là kho nguyên phụ liệu, các khu còn lại là kho thành phẩm.
 */
const zoneWarehouseType = (zone) =>
  ZONE_WAREHOUSE_TYPES.includes(zone?.warehouseType)
    ? zone.warehouseType
    : zone?.code === "A"
      ? "RAW_MATERIAL"
      : "FINISHED_GOODS";
/** UC-022 - [QUẢN LÝ KHU KHO] Tìm khu theo mã trong một bản sơ đồ (snapshot). */
const findZone = (snapshot, zoneCode) =>
  (snapshot?.zones || []).find((zone) => zone.code === zoneCode);
/** UC-022 - [QUẢN LÝ KHU KHO] Loại kho của khu có mã zoneCode trong bản sơ đồ. */
const zoneTypeOf = (snapshot, zoneCode) =>
  zoneWarehouseType(findZone(snapshot, zoneCode) || { code: zoneCode });
/**
 * UC-023, UC-024 - [QUẢN LÝ KHU KHO] Ô kệ của khu có dùng đơn vị sức chứa riêng không. Khu nguyên phụ liệu và khu hàng lỗi
 * (chứa cả nguyên phụ liệu lỗi) chọn đơn vị (mét, kg, cái...) và cho sức chứa số thực;
 * khu thành phẩm luôn tính theo chiếc (số nguyên).
 */
const usesMaterialUnits = (snapshot, zoneCode) =>
  zoneTypeOf(snapshot, zoneCode) !== "FINISHED_GOODS";
/** UC-023, UC-024 - [QUẢN LÝ KHU KHO] Chuẩn hóa dữ liệu khu gửi lên: mã in hoa, tên, loại kho, trạng thái, ghi chú. */
const normalizeZone = (input, existing = {}) => ({
  code: String(input.code ?? existing.code ?? "")
    .toUpperCase()
    .trim(),
  name: String(input.name ?? existing.name ?? "").trim(),
  // Giữ trường type (STORAGE / WORK) cũ cho tương thích; khu mới mặc định là khu lưu trữ.
  type: (input.type ?? existing.type) === "WORK" ? "WORK" : "STORAGE",
  warehouseType: ZONE_WAREHOUSE_TYPES.includes(input.warehouseType)
    ? input.warehouseType
    : zoneWarehouseType(existing.code ? existing : input),
  status:
    (input.status ?? existing.status) === "INACTIVE" ? "INACTIVE" : "ACTIVE",
  note: String(input.note ?? existing.note ?? "").slice(0, 500),
});
// Kiểm tra số nguyên dương không vượt quá giới hạn
const positive = (value, max) =>
  Number.isSafeInteger(Number(value)) &&
  Number(value) >= 1 &&
  Number(value) <= max;
// Sinh barcode cho ô từ mã vị trí
const barcodeFor = (code) =>
  `LOC-${code}-${randomBytes(6).toString("hex").toUpperCase()}`;
// Kiểm tra các ô kệ còn đang chứa hàng khả dụng hay không (không được xóa / thu nhỏ kệ còn hàng)
const activeBinUsage = async (binIds, session = null) => {
  if (!binIds.length) return false;
  const [locations, unit, roll, lot, allocations] = await Promise.all([
    WarehouseLocation.find({ _id: { $in: binIds } })
      .select("currentOccupancy plannedReservedQty")
      .session(session)
      .lean(),
    ProductUnit.exists({
      warehouseId: { $in: binIds },
      inventoryStatus: "AVAILABLE",
    }).session(session),
    FabricRoll.exists({
      locationId: { $in: binIds },
      currentLengthMeters: { $gt: 0 },
    }).session(session),
    MaterialStockLot.exists({
      currentQty: { $gt: 0 },
      allocations: {
        $elemMatch: { locationId: { $in: binIds }, putawayQty: { $gt: 0 } },
      },
    }).session(session),
    PutawayAllocation.find({
      status: "CONFIRMED",
      "lines.targetLocationId": { $in: binIds },
    })
      .select("lines")
      .session(session)
      .lean(),
  ]);
  const idSet = new Set(binIds.map(id));
  const pending = allocations.some((allocation) =>
    allocation.lines.some(
      (line) =>
        idSet.has(id(line.targetLocationId)) &&
        line.allocatedQuantity -
          (line.placedQuantity || 0) -
          (line.shortageQuantity || 0) >
          0,
    ),
  );
  return (
    locations.some(
      (location) =>
        (location.currentOccupancy || 0) > 0 ||
        (location.plannedReservedQty || 0) > 0,
    ) || Boolean(unit || roll || lot || pending)
  );
};
// Ghi nhật ký hệ thống (audit) cho mỗi thay đổi sơ đồ
const audit = (user, action, target, before, after, session) =>
  SystemLog.create(
    [
      {
        actorId: user._id,
        actorRole: user.roleCode,
        majorFeature: "WAREHOUSE_LAYOUT",
        subFeature: "FINISHED_GOODS",
        action,
        targetCollection: target.collection.name,
        targetId: target._id,
        beforeSnapshot: before,
        afterSnapshot: after,
      },
    ],
    { session },
  );

// UC-022 - Xem sơ đồ kho đang áp dụng
export async function getLayout() {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  })
    .populate("updatedByUserId", "fullName")
    .populate("publishedByUserId", "fullName");
  if (layout) return presentLayout(layout);
  return {
    warehouseType: "FINISHED_GOODS",
    activeVersion: 0,
    active: snap(),
    draft: null,
    draftVersion: 0,
  };
}

// UC-023, UC-024 - Mở bản nháp sơ đồ và kiểm tra bản nháp có phải mới nhất không
export async function openDraft(user) {
  let layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout) {
    try {
      layout = await WarehouseLayout.create({
        warehouseType: "FINISHED_GOODS",
        updatedByUserId: user._id,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      layout = await WarehouseLayout.findOne({
        warehouseType: "FINISHED_GOODS",
      });
    }
  }
  if (layout.draft && layout.draftBaseVersion === layout.activeVersion) {
    return presentLayout(layout);
  }
  const filter = layout.draft
    ? {
        _id: layout._id,
        activeVersion: layout.activeVersion,
        draftVersion: layout.draftVersion,
      }
    : { _id: layout._id, draft: null };
  const updated = await WarehouseLayout.findOneAndUpdate(
    filter,
    {
      $set: {
        draft: snap(layout.active),
        draftBaseVersion: layout.activeVersion,
        updatedByUserId: user._id,
      },
      $inc: { draftVersion: 1 },
    },
    { new: true },
  );
  if (updated)
    await audit(
      user,
      layout.draft ? "RESET_DRAFT" : "OPEN_DRAFT",
      layout,
      {
        activeVersion: layout.activeVersion,
        draftBaseVersion: layout.draftBaseVersion,
      },
      {
        draftVersion: updated.draftVersion,
        draftBaseVersion: updated.draftBaseVersion,
      },
    );
  return presentLayout(updated || (await WarehouseLayout.findById(layout._id)));
}

/** Làm mới bản nháp theo sơ đồ đang áp dụng khi sơ đồ đó vừa thay đổi, không làm đổi sơ đồ đang áp dụng. */
export async function resetDraft(user, version) {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout?.draft) fail("NO_DRAFT", "Chưa có bản nháp");
  if (Number(version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  const updated = await WarehouseLayout.findOneAndUpdate(
    {
      _id: layout._id,
      activeVersion: layout.activeVersion,
      draftVersion: layout.draftVersion,
    },
    {
      $set: {
        draft: snap(layout.active),
        draftBaseVersion: layout.activeVersion,
        updatedByUserId: user._id,
      },
      $inc: { draftVersion: 1 },
    },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Sơ đồ đã thay đổi");
  await audit(
    user,
    "RESET_DRAFT",
    layout,
    {
      draftVersion: layout.draftVersion,
      draftBaseVersion: layout.draftBaseVersion,
    },
    {
      draftVersion: updated.draftVersion,
      draftBaseVersion: updated.draftBaseVersion,
    },
  );
  return presentLayout(updated);
}

/** UC-023 - Thêm kệ vào bản nháp: sinh id và barcode cố định một lần duy nhất khi kệ được thêm. */
export async function addRack(user, input) {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout?.draft) fail("NO_DRAFT", "Hãy mở bản nháp trước");
  if (Number(input.version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  const zoneCode = String(input.zoneCode || "")
    .toUpperCase()
    .trim();
  const rackCode = String(input.code || "")
    .toUpperCase()
    .trim();
  const floors = Number(input.floors ?? 3);
  const binsPerFloor = Number(input.binsPerFloor ?? 1);
  const capacityPerBin = Number(input.capacityPerBin ?? 0);
  // UC-023 - [QUẢN LÝ KHU KHO] Quy tắc sức chứa theo loại kho của khu
  const materialUnits = usesMaterialUnits(layout.draft, zoneCode);
  const capacityUnit = materialUnits
    ? normalizeMaterialUnit(input.capacityUnit)
    : "PIECE";
  if (
    !codePattern.test(rackCode) ||
    !positive(floors, 12) ||
    !positive(binsPerFloor, 20) ||
    floors * binsPerFloor > 120 ||
    (materialUnits
      ? !Number.isFinite(capacityPerBin) || capacityPerBin > 100000000
      : !Number.isSafeInteger(capacityPerBin)) ||
    capacityPerBin < 0 ||
    (materialUnits && !isValidMaterialUnit(capacityUnit)) ||
    // UC-023 - [QUẢN LÝ KHU KHO] Chỉ thêm kệ vào khu đang có trong bản nháp và đang hoạt động
    findZone(layout.draft, zoneCode)?.status !== "ACTIVE"
  ) {
    fail(
      "INVALID_RACK",
      "Kệ, khu, số tầng/ô hoặc sức chứa mỗi ô không hợp lệ",
      400,
    );
  }
  if (
    layout.draft.racks.some(
      (rack) => rack.zoneCode === zoneCode && rack.code === rackCode,
    )
  ) {
    fail("DUPLICATE_RACK", "Mã kệ đã tồn tại");
  }
  const rackId = new mongoose.Types.ObjectId();
  const rack = {
    id: rackId,
    code: rackCode,
    name: String(input.name || rackCode).trim(),
    zoneCode,
    status: "ACTIVE",
    note: String(input.note || ""),
    floors,
    binsPerFloor,
  };
  const bins = [];
  for (let floorNo = 1; floorNo <= floors; floorNo += 1) {
    for (let binNo = 1; binNo <= binsPerFloor; binNo += 1) {
      const locationCode = `${zoneCode}-${rackCode}-T${floorNo}-O${String(binNo).padStart(2, "0")}`;
      if (layout.draft.bins.some((bin) => bin.locationCode === locationCode))
        fail("DUPLICATE_BIN", "Mã ô đã tồn tại");
      bins.push({
        id: new mongoose.Types.ObjectId(),
        rackId,
        locationCode,
        displayName: locationCode,
        barcode: barcodeFor(locationCode),
        floorNo,
        binNo,
        capacity: capacityPerBin,
        capacityUnit,
        allowedSkuMode: "SINGLE",
        allowedSkuIds: [],
        status: "ACTIVE",
        note: "",
      });
    }
  }
  const updated = await WarehouseLayout.findOneAndUpdate(
    {
      _id: layout._id,
      draftVersion: layout.draftVersion,
      activeVersion: layout.draftBaseVersion,
    },
    {
      $push: { "draft.racks": rack, "draft.bins": { $each: bins } },
      $inc: { draftVersion: 1 },
      $set: { updatedByUserId: user._id },
    },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  await audit(
    user,
    "ADD_RACK",
    layout,
    { draftVersion: layout.draftVersion },
    {
      rackCode: `${zoneCode}-${rackCode}`,
      bins: bins.length,
      draftVersion: updated.draftVersion,
    },
  );
  return presentLayout(updated);
}

// UC-024 - Lưu thay đổi của bản nháp (vị trí, trạng thái, sức chứa của kệ / ô)
export async function saveDraft(user, input) {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout?.draft) fail("NO_DRAFT", "Hãy mở bản nháp trước");
  if (Number(input.version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  const draft = snap(layout.draft);
  // UC-024 - [QUẢN LÝ KHU KHO] Thay cả danh sách khu (dùng khi bản nháp chưa có khu nào); giữ loại kho của khu
  if (input.zones)
    draft.zones = input.zones.map((zone) =>
      normalizeZone(zone, findZone(draft, String(zone.code || "").toUpperCase().trim())),
    );
  if (input.racks) {
    const byId = new Map(draft.racks.map((rack) => [id(rack.id), rack]));
    for (const change of input.racks) {
      const rack = byId.get(id(change.id));
      if (!rack) fail("RACK_NOT_FOUND", "Không tìm thấy kệ", 404);
      if (change.name !== undefined) rack.name = String(change.name).trim();
      if (change.status !== undefined) rack.status = change.status;
      if (change.note !== undefined) rack.note = String(change.note);
    }
  }
  if (input.bins) {
    const byId = new Map(draft.bins.map((bin) => [id(bin.id), bin]));
    for (const change of input.bins) {
      const bin = byId.get(id(change.id));
      if (!bin) fail("BIN_NOT_FOUND", "Không tìm thấy ô", 404);
      for (const field of [
        "displayName",
        "capacity",
        "capacityUnit",
        "status",
        "note",
      ]) {
        if (change[field] !== undefined) bin[field] = change[field];
      }
    }
  }
  if (input.nearFullThreshold !== undefined)
    draft.nearFullThreshold = Number(input.nearFullThreshold);
  const errors = await validateSnapshot(draft);
  if (errors.length) fail("INVALID_LAYOUT", errors.join("; "));
  const updated = await WarehouseLayout.findOneAndUpdate(
    {
      _id: layout._id,
      draftVersion: layout.draftVersion,
      activeVersion: layout.draftBaseVersion,
    },
    { $set: { draft, updatedByUserId: user._id }, $inc: { draftVersion: 1 } },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  await audit(
    user,
    "SAVE_DRAFT",
    layout,
    { draftVersion: layout.draftVersion },
    {
      draftVersion: updated.draftVersion,
      zones: draft.zones.length,
      racks: draft.racks.length,
      bins: draft.bins.length,
    },
  );
  return presentLayout(updated);
}

// UC-024 - Bỏ một kệ khỏi bản nháp (chặn nếu kệ còn hàng)
export async function removeDraftRack(user, rackId, version) {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout?.draft) fail("NO_DRAFT", "Chưa có bản nháp");
  if (Number(version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  if (!layout.draft.racks.some((rack) => id(rack.id) === id(rackId)))
    fail("RACK_NOT_FOUND", "Không tìm thấy kệ", 404);
  const activeBins = layout.active.bins.filter(
    (bin) => id(bin.rackId) === id(rackId),
  );
  if (await activeBinUsage(activeBins.map((bin) => bin.id)))
    fail(
      "RACK_IN_USE",
      "Kệ còn hàng hoặc hàng chờ xếp. Hãy chuyển hàng sang kệ khác và xử lý phần chờ xếp trước khi xóa.",
    );
  const draft = snap(layout.draft);
  draft.racks = draft.racks.filter((rack) => id(rack.id) !== id(rackId));
  draft.bins = draft.bins.filter((bin) => id(bin.rackId) !== id(rackId));
  const updated = await WarehouseLayout.findOneAndUpdate(
    {
      _id: layout._id,
      draftVersion: layout.draftVersion,
      activeVersion: layout.draftBaseVersion,
    },
    { $set: { draft, updatedByUserId: user._id }, $inc: { draftVersion: 1 } },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  await audit(
    user,
    "REMOVE_RACK",
    layout,
    { rackId, draftVersion: layout.draftVersion },
    { draftVersion: updated.draftVersion },
  );
  return presentLayout(updated);
}

// UC-024 - Đổi số tầng / số ô của kệ trong bản nháp
export async function resizeDraftRack(user, rackId, input) {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  });
  if (!layout?.draft) fail("NO_DRAFT", "Chưa có bản nháp");
  if (Number(input.version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  const floors = Number(input.floors);
  const binsPerFloor = Number(input.binsPerFloor);
  if (
    !positive(floors, 12) ||
    !positive(binsPerFloor, 20) ||
    floors * binsPerFloor > 120
  ) {
    fail("INVALID_RACK", "Số tầng hoặc số ô không hợp lệ", 400);
  }
  const draft = snap(layout.draft);
  const rack = draft.racks.find((item) => id(item.id) === id(rackId));
  if (!rack) fail("RACK_NOT_FOUND", "Không tìm thấy kệ", 404);
  rack.floors = floors;
  rack.binsPerFloor = binsPerFloor;
  const existing = draft.bins.filter((bin) => id(bin.rackId) === id(rackId));
  // UC-024 - [QUẢN LÝ KHU KHO] Ô mới sinh thêm dùng cùng đơn vị với ô cũ nếu khu dùng đơn vị riêng (nguyên phụ liệu / hàng lỗi)
  const capacityUnit = usesMaterialUnits(draft, rack.zoneCode)
    ? existing[0]?.capacityUnit || "PIECE"
    : "PIECE";
  draft.bins = draft.bins.filter((bin) => id(bin.rackId) !== id(rackId));
  for (let floorNo = 1; floorNo <= floors; floorNo += 1)
    for (let binNo = 1; binNo <= binsPerFloor; binNo += 1) {
      const found = existing.find(
        (bin) => bin.floorNo === floorNo && bin.binNo === binNo,
      );
      if (found) {
        draft.bins.push(found);
        continue;
      }
      const locationCode = `${rack.zoneCode}-${rack.code}-T${floorNo}-O${String(binNo).padStart(2, "0")}`;
      draft.bins.push({
        id: new mongoose.Types.ObjectId(),
        rackId: rack.id,
        locationCode,
        displayName: locationCode,
        barcode: barcodeFor(locationCode),
        floorNo,
        binNo,
        capacity: 0,
        capacityUnit,
        allowedSkuMode: "SINGLE",
        allowedSkuIds: [],
        status: "ACTIVE",
      });
    }
  const errors = await validateSnapshot(draft);
  if (errors.length) fail("INVALID_LAYOUT", errors.join("; "));
  const updated = await WarehouseLayout.findOneAndUpdate(
    {
      _id: layout._id,
      draftVersion: layout.draftVersion,
      activeVersion: layout.draftBaseVersion,
    },
    { $set: { draft, updatedByUserId: user._id }, $inc: { draftVersion: 1 } },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  await audit(
    user,
    "RESIZE_RACK",
    layout,
    { rackId, draftVersion: layout.draftVersion },
    { floors, binsPerFloor, draftVersion: updated.draftVersion },
  );
  return presentLayout(updated);
}

/* ---------- UC-023, UC-024 - [QUẢN LÝ KHU KHO] Thêm / sửa / xóa khu trong bản nháp ---------- */

/** UC-023, UC-024 - [QUẢN LÝ KHU KHO] Lấy sơ đồ có bản nháp và kiểm tra phiên bản bản nháp người dùng đang sửa. */
async function draftForZoneChange(version) {
  const layout = await WarehouseLayout.findOne({ warehouseType: "FINISHED_GOODS" });
  if (!layout?.draft) fail("NO_DRAFT", "Hãy mở bản nháp trước");
  if (Number(version) !== layout.draftVersion)
    fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  return layout;
}

/**
 * UC-023, UC-024 - [QUẢN LÝ KHU KHO] Kiểm tra bản nháp rồi ghi đè, tăng draftVersion và ghi nhật ký.
 * Ghi có điều kiện theo phiên bản để hai quản lý sửa cùng lúc không ghi đè nhau.
 */
async function commitZoneDraft(user, layout, draft, action, detail) {
  const errors = await validateSnapshot(draft);
  if (errors.length) fail("INVALID_LAYOUT", errors.join("; "));
  const updated = await WarehouseLayout.findOneAndUpdate(
    { _id: layout._id, draftVersion: layout.draftVersion, activeVersion: layout.draftBaseVersion },
    { $set: { draft, updatedByUserId: user._id }, $inc: { draftVersion: 1 } },
    { new: true },
  );
  if (!updated) fail("VERSION_CONFLICT", "Bản nháp đã thay đổi");
  await audit(user, action, layout, { draftVersion: layout.draftVersion },
    { ...detail, draftVersion: updated.draftVersion });
  return presentLayout(updated);
}

/**
 * UC-023 - [QUẢN LÝ KHU KHO] Thêm khu mới vào bản nháp.
 * Xử lý: chuẩn hóa mã / tên / loại kho; kiểm tra mã đúng định dạng, chưa trùng, có tên, loại kho hợp lệ
 * (nguyên phụ liệu, thành phẩm hoặc hàng lỗi) và chưa vượt 30 khu. Khu mới luôn ở trạng thái hoạt động.
 * Khu chỉ thực sự có trong kho khi quản lý áp dụng (công bố) sơ đồ.
 */
export async function addDraftZone(user, input) {
  const layout = await draftForZoneChange(input.version);
  const draft = snap(layout.draft);
  const zone = normalizeZone({ ...input, status: "ACTIVE" });
  if (!codePattern.test(zone.code) || !zone.name || zone.name.length > 100)
    fail("INVALID_ZONE", "Mã khu (chữ in hoa, số, - hoặc _) hoặc tên khu không hợp lệ", 400);
  if (!ZONE_WAREHOUSE_TYPES.includes(input.warehouseType))
    fail("INVALID_ZONE", "Hãy chọn khu thuộc kho nguyên phụ liệu, thành phẩm hoặc hàng lỗi", 400);
  if (findZone(draft, zone.code)) fail("DUPLICATE_ZONE", `Mã khu ${zone.code} đã tồn tại`);
  if (draft.zones.length >= 30) fail("ZONE_LIMIT", "Sơ đồ đã đủ 30 khu");
  draft.zones.push(zone);
  return commitZoneDraft(user, layout, draft, "ADD_ZONE", { zone });
}

/**
 * UC-024 - [QUẢN LÝ KHU KHO] Sửa khu trong bản nháp: tên, ghi chú, trạng thái và loại kho.
 * Không đổi mã khu vì mã khu nằm trong mã của mọi ô kệ (A-01-T1-O01).
 * Chỉ đổi loại kho khi khu chưa có kệ (ô đã có hàng không thể đổi sang kho khác).
 * Ngừng dùng khu: validateSnapshot chặn nếu kệ trong khu còn hàng hoặc hàng chờ xếp.
 */
export async function updateDraftZone(user, zoneCode, input) {
  const layout = await draftForZoneChange(input.version);
  const draft = snap(layout.draft);
  const code = String(zoneCode || "").toUpperCase().trim();
  const current = findZone(draft, code);
  if (!current) fail("ZONE_NOT_FOUND", "Không tìm thấy khu", 404);
  const next = normalizeZone({ ...input, code }, current);
  if (!next.name || next.name.length > 100) fail("INVALID_ZONE", "Tên khu không hợp lệ", 400);
  const hasRacks = draft.racks.some((rack) => rack.zoneCode === code);
  if (next.warehouseType !== zoneWarehouseType(current) && hasRacks)
    fail("ZONE_HAS_RACKS", "Khu đang có kệ nên không thể đổi loại kho. Hãy xóa hoặc chuyển hết kệ trước.");
  draft.zones = draft.zones.map((zone) => (zone.code === code ? next : zone));
  return commitZoneDraft(user, layout, draft, "UPDATE_ZONE", { before: current, after: next });
}

/**
 * UC-024 - [QUẢN LÝ KHU KHO] Xóa khu khỏi bản nháp.
 * Chỉ xóa được khu không còn kệ nào trong bản nháp: quản lý phải xóa các kệ của khu trước
 * (việc xóa kệ đã kiểm tra kệ không còn hàng). Không cho xóa khu cuối cùng của sơ đồ.
 */
export async function removeDraftZone(user, zoneCode, version) {
  const layout = await draftForZoneChange(version);
  const draft = snap(layout.draft);
  const code = String(zoneCode || "").toUpperCase().trim();
  const current = findZone(draft, code);
  if (!current) fail("ZONE_NOT_FOUND", "Không tìm thấy khu", 404);
  const rackCount = draft.racks.filter((rack) => rack.zoneCode === code).length;
  if (rackCount)
    fail("ZONE_HAS_RACKS", `Khu ${code} còn ${rackCount} kệ. Hãy xóa hết kệ của khu trước khi xóa khu.`);
  if (draft.zones.length <= 1) fail("LAST_ZONE", "Sơ đồ phải còn ít nhất một khu");
  draft.zones = draft.zones.filter((zone) => zone.code !== code);
  return commitZoneDraft(user, layout, draft, "REMOVE_ZONE", { zone: current });
}

// UC-024 - Kiểm tra toàn bộ bản nháp: mã trùng, chồng lấn, sức chứa, ô còn hàng...
export async function validateSnapshot(draft, session) {
  const errors = [];
  const unique = (values) => new Set(values).size === values.length;
  if (
    !Number.isFinite(draft.nearFullThreshold) ||
    draft.nearFullThreshold <= 0 ||
    draft.nearFullThreshold >= 1
  )
    errors.push("Ngưỡng gần đầy phải từ 0 đến 1");
  if (
    draft.zones.length > 30 ||
    draft.racks.length > 200 ||
    draft.bins.length > 2000
  )
    errors.push("Sơ đồ vượt giới hạn kích thước");
  if (
    !unique(draft.zones.map((zone) => zone.code)) ||
    !unique(draft.bins.map((bin) => bin.locationCode)) ||
    !unique(draft.bins.map((bin) => bin.barcode))
  )
    errors.push("Mã khu, ô hoặc barcode bị trùng");
  // UC-024 - [QUẢN LÝ KHU KHO] Kệ được đặt trong bất kỳ khu nào có trong sơ đồ
  const zoneCodes = new Set(draft.zones.map((zone) => zone.code));
  const rackIds = new Set(draft.racks.map((rack) => id(rack.id)));
  const rackById = new Map(draft.racks.map((rack) => [id(rack.id), rack]));
  for (const zone of draft.zones) {
    if (
      !codePattern.test(zone.code) ||
      !zone.name ||
      !["STORAGE", "WORK"].includes(zone.type || "STORAGE") ||
      // UC-024 - [QUẢN LÝ KHU KHO] Loại kho nếu có phải là nguyên phụ liệu, thành phẩm hoặc hàng lỗi
      (zone.warehouseType && !ZONE_WAREHOUSE_TYPES.includes(zone.warehouseType)) ||
      !["ACTIVE", "INACTIVE"].includes(zone.status)
    )
      errors.push(`Khu ${zone.code} không hợp lệ`);
  }
  for (const rack of draft.racks) {
    if (
      !zoneCodes.has(rack.zoneCode) ||
      !codePattern.test(rack.code) ||
      !rack.name ||
      !positive(rack.floors, 12) ||
      !positive(rack.binsPerFloor, 20) ||
      !["ACTIVE", "INACTIVE"].includes(rack.status)
    )
      errors.push(`Kệ ${rack.code} không hợp lệ`);
  }
  if (!unique(draft.racks.map((rack) => `${rack.zoneCode}:${rack.code}`)))
    errors.push("Mã kệ bị trùng trong khu");
  for (const bin of draft.bins) {
    const parentRack = rackById.get(id(bin.rackId));
    if (
      !rackIds.has(id(bin.rackId)) ||
      !/^[A-Z0-9_-]+-T\d+-O\d+$/.test(bin.locationCode) ||
      // UC-024 - [QUẢN LÝ KHU KHO] Khu nguyên phụ liệu / hàng lỗi: sức chứa số thực + đơn vị; khu thành phẩm: số nguyên
      (parentRack && usesMaterialUnits(draft, parentRack.zoneCode)
        ? !Number.isFinite(bin.capacity) ||
          bin.capacity > 100000000 ||
          !isValidMaterialUnit(bin.capacityUnit || "PIECE")
        : !Number.isSafeInteger(bin.capacity)) ||
      bin.capacity < 0 ||
      !["ACTIVE", "LOCKED", "INACTIVE"].includes(bin.status)
    )
      errors.push(`Ô ${bin.locationCode} không hợp lệ`);
  }
  const existing = await WarehouseLocation.find({
    _id: { $in: draft.bins.map((bin) => bin.id) },
  })
    .select(
      "_id currentOccupancy plannedReservedQty capacityUnit warehouseType",
    )
    .session(session || null)
    .lean();
  const byId = new Map(existing.map((item) => [id(item._id), item]));
  const [actualGroups, plans] = await Promise.all([
    ProductUnit.aggregate([
      {
        $match: {
          warehouseId: {
            $in: draft.bins.map((bin) => new mongoose.Types.ObjectId(bin.id)),
          },
          inventoryStatus: "AVAILABLE",
        },
      },
      {
        $group: {
          _id: "$warehouseId",
          quantity: { $sum: 1 },
        },
      },
    ]).session(session || null),
    PutawayAllocation.find({
      status: "CONFIRMED",
      "lines.targetLocationId": {
        $in: draft.bins.map((bin) => bin.id),
      },
    })
      .select("lines")
      .session(session || null)
      .lean(),
  ]);
  const actualByBin = new Map();
  const reservedByBin = new Map();
  for (const group of actualGroups) {
    const binId = id(group._id);
    actualByBin.set(binId, (actualByBin.get(binId) || 0) + group.quantity);
  }
  for (const plan of plans)
    for (const line of plan.lines) {
      const binId = id(line.targetLocationId);
      const remaining = Math.max(
        0,
        line.allocatedQuantity -
          (line.placedQuantity || 0) -
          (line.shortageQuantity || 0),
      );
      reservedByBin.set(binId, (reservedByBin.get(binId) || 0) + remaining);
    }
  for (const rack of draft.racks.filter((item) => item.status === "INACTIVE")) {
    const rackBinIds = draft.bins
      .filter((bin) => id(bin.rackId) === id(rack.id))
      .map((bin) => bin.id);
    if (await activeBinUsage(rackBinIds, session))
      errors.push(
        `Kệ ${rack.zoneCode}-${rack.code} còn hàng hoặc hàng chờ xếp. Hãy chuyển hàng sang kệ khác và xử lý phần chờ xếp trước khi ngừng dùng`,
      );
  }
  // UC-024 - [QUẢN LÝ KHU KHO] Ngừng dùng khu: mọi ô của các kệ trong khu phải hết hàng và hết hàng chờ xếp
  for (const zone of draft.zones.filter((item) => item.status === "INACTIVE")) {
    const zoneRackIds = new Set(
      draft.racks.filter((rack) => rack.zoneCode === zone.code).map((rack) => id(rack.id)),
    );
    const zoneBinIds = draft.bins
      .filter((bin) => zoneRackIds.has(id(bin.rackId)))
      .map((bin) => bin.id);
    if (await activeBinUsage(zoneBinIds, session))
      errors.push(
        `Khu ${zone.code} còn hàng hoặc hàng chờ xếp. Hãy chuyển hàng sang khu khác trước khi ngừng dùng khu`,
      );
  }
  for (const bin of draft.bins) {
    const stored = byId.get(id(bin.id));
    // UC-024 - [QUẢN LÝ KHU KHO] Loại kho của ô lấy theo khu chứa kệ (nguyên phụ liệu / thành phẩm / hàng lỗi)
    const zoneCode = rackById.get(id(bin.rackId))?.zoneCode;
    const warehouseType = zoneTypeOf(draft, zoneCode);
    if (stored && stored.warehouseType !== warehouseType)
      errors.push(`Ô ${bin.locationCode} không đúng loại kho`);
    // Khu nguyên phụ liệu / hàng lỗi: kiểm tra đổi đơn vị và sức chứa theo đơn vị;
    // khu thành phẩm: đối soát số chiếc thực tế và phần giữ chỗ ở dưới.
    if (usesMaterialUnits(draft, zoneCode)) {
      if (
        stored &&
        stored.capacityUnit &&
        stored.capacityUnit !== (bin.capacityUnit || "PIECE")
      ) {
        const [roll, lot] = await Promise.all([
          FabricRoll.exists({ locationId: bin.id }).session(session || null),
          MaterialStockLot.exists({ "allocations.locationId": bin.id }).session(
            session || null,
          ),
        ]);
        if ((stored.currentOccupancy || 0) > 0 || roll || lot)
          errors.push(
            `Ô ${bin.locationCode} đã có hàng hoặc phân bổ, không thể đổi đơn vị`,
          );
      }
      if (stored && bin.capacity + 1e-8 < (stored.currentOccupancy || 0))
        errors.push(
          `Ô ${bin.locationCode} không đủ sức chứa cho nguyên phụ liệu`,
        );
      continue;
    }
    if (
      stored &&
      (stored.currentOccupancy || 0) !== (actualByBin.get(id(bin.id)) || 0)
    )
      errors.push(`Ô ${bin.locationCode} cần đối soát số hàng thực tế`);
    if (
      stored &&
      (stored.plannedReservedQty || 0) !== (reservedByBin.get(id(bin.id)) || 0)
    )
      errors.push(`Ô ${bin.locationCode} cần đối soát phần giữ chỗ`);
    if (
      stored &&
      bin.capacity <
        Math.max(
          stored.currentOccupancy || 0,
          actualByBin.get(id(bin.id)) || 0,
        ) +
          (stored.plannedReservedQty || 0)
    ) {
      errors.push(
        `Ô ${bin.locationCode} không đủ sức chứa cho hàng và chỗ đã giữ`,
      );
    }
  }
  return errors;
}

// UC-024 - Kiểm tra bản nháp hiện tại trước khi công bố
export async function validateDraft() {
  const layout = await WarehouseLayout.findOne({
    warehouseType: "FINISHED_GOODS",
  }).lean();
  if (!layout?.draft) fail("NO_DRAFT", "Chưa có bản nháp");
  const errors = await validateSnapshot(layout.draft);
  if (layout.draftBaseVersion !== layout.activeVersion)
    errors.push("Bản nháp dựa trên sơ đồ cũ");
  const keepIds = new Set(layout.draft.bins.map((bin) => id(bin.id)));
  const removed = layout.active.bins.filter((bin) => !keepIds.has(id(bin.id)));
  for (const bin of removed) {
    if (await activeBinUsage([bin.id]))
      errors.push(
        `Ô ${bin.locationCode} còn hàng hoặc hàng chờ xếp. Hãy chuyển hàng sang kệ khác trước khi xóa`,
      );
  }
  const clashes = await WarehouseLocation.find({
    _id: { $nin: layout.draft.bins.map((bin) => bin.id) },
    $or: [
      {
        locationCode: { $in: layout.draft.bins.map((bin) => bin.locationCode) },
      },
      { barcode: { $in: layout.draft.bins.map((bin) => bin.barcode) } },
    ],
  })
    .select("locationCode")
    .lean();
  if (clashes.length)
    errors.push(
      `Mã ô đã được dùng: ${clashes.map((item) => item.locationCode).join(", ")}`,
    );
  return {
    errors,
    draftVersion: layout.draftVersion,
    activeVersion: layout.activeVersion,
  };
}

/** UC-024 - Công bố sơ đồ: áp dụng mọi ô trong một transaction; bản nháp đã cũ không thể công bố một phần. */
export async function publishDraft(user, version) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const layout = await WarehouseLayout.findOne({
        warehouseType: "FINISHED_GOODS",
      }).session(session);
      if (!layout?.draft) fail("NO_DRAFT", "Chưa có bản nháp");
      if (
        Number(version) !== layout.draftVersion ||
        layout.draftBaseVersion !== layout.activeVersion
      )
        fail("VERSION_CONFLICT", "Sơ đồ đã thay đổi");
      const draft = snap(layout.draft);
      const errors = await validateSnapshot(draft, session);
      if (errors.length) fail("INVALID_LAYOUT", errors.join("; "));
      const locationLogs = [];
      const oldById = new Map(
        layout.active.bins.map((item) => [id(item.id), item]),
      );
      const zoneByCode = new Map(draft.zones.map((zone) => [zone.code, zone]));
      const keepIds = new Set(draft.bins.map((bin) => id(bin.id)));
      for (const old of layout.active.bins) {
        if (keepIds.has(id(old.id))) continue;
        const stored = await WarehouseLocation.findById(old.id).session(
          session,
        );
        if (await activeBinUsage([old.id], session))
          fail(
            "BIN_IN_USE",
            `Ô ${old.locationCode} còn hàng hoặc hàng chờ xếp. Hãy chuyển hàng sang kệ khác trước khi xóa`,
          );
        await WarehouseLocation.updateOne(
          { _id: old.id },
          {
            $set: {
              status: "INACTIVE",
              isDeleted: true,
              deletedAt: new Date(),
            },
          },
          { session },
        );
        locationLogs.push({
          actorId: user._id,
          actorRole: user.roleCode,
          majorFeature: "WAREHOUSE_LAYOUT",
          subFeature: "LOCATION",
          action: "REMOVE_BIN",
          targetCollection: "warehouse_locations",
          targetId: old.id,
          targetCode: old.locationCode,
          beforeSnapshot: { status: old.status },
          afterSnapshot: { status: "INACTIVE" },
        });
      }
      for (const bin of draft.bins) {
        const rack = draft.racks.find((item) => id(item.id) === id(bin.rackId));
        // Giữ trạng thái đã cấu hình của từng ô; vị trí được công bố sẽ không khả dụng
        // khi kệ hoặc khu chứa nó đang ngừng hoạt động.
        const effectiveStatus =
          rack.status === "ACTIVE" &&
          zoneByCode.get(rack.zoneCode)?.status === "ACTIVE"
            ? bin.status
            : "INACTIVE";
        const old = await WarehouseLocation.findById(bin.id).session(session);
        if (old && id(old._id) !== id(bin.id))
          fail("BIN_CONFLICT", "ID ô không hợp lệ");
        const conflict = await WarehouseLocation.findOne({
          _id: { $ne: bin.id },
          $or: [{ locationCode: bin.locationCode }, { barcode: bin.barcode }],
        })
          .session(session)
          .lean();
        if (conflict)
          fail("DUPLICATE_LOCATION", `Mã ô ${bin.locationCode} đã được dùng`);
        if (!old)
          await WarehouseBarcodeHistory.create(
            [{ barcode: bin.barcode, locationId: bin.id }],
            { session },
          );
        await WarehouseLocation.updateOne(
          { _id: bin.id },
          {
            $set: {
              locationCode: bin.locationCode,
              barcode: bin.barcode,
              // UC-024 - [QUẢN LÝ KHU KHO] Loại kho của ô = loại kho của khu (nguyên phụ liệu / thành phẩm / hàng lỗi)
              warehouseType: zoneTypeOf(draft, rack.zoneCode),
              zoneCode: rack.zoneCode,
              rackCode: rack.code,
              rackName: rack.name,
              shelfCode: `T${bin.floorNo}`,
              floorNo: bin.floorNo,
              binNo: bin.binNo,
              displayName: bin.displayName,
              maxCapacity: bin.capacity,
              capacityUnit: usesMaterialUnits(draft, rack.zoneCode)
                ? bin.capacityUnit || "PIECE"
                : "PIECE",
              layoutBin: true,
              allowedSkuMode: bin.allowedSkuMode,
              allowedSkuIds: bin.allowedSkuIds,
              status: effectiveStatus,
              layoutVersion: layout.activeVersion + 1,
              isDeleted: false,
              deletedAt: null,
            },
            $setOnInsert: { currentOccupancy: 0, plannedReservedQty: 0 },
          },
          { upsert: true, session },
        );
        const before = oldById.get(id(bin.id));
        // Lấy cấu hình (trạng thái, sức chứa, SKU) của một kệ / ô
        const config = (item) =>
          item && {
            displayName: item.displayName,
            capacity: item.capacity,
            capacityUnit: item.capacityUnit,
            allowedSkuMode: item.allowedSkuMode,
            allowedSkuIds: item.allowedSkuIds.map(id),
            status: item.status,
            barcode: item.barcode,
          };
        const beforeConfig = before && {
          ...config(before),
          effectiveStatus: old?.status,
        };
        const afterConfig = { ...config(bin), effectiveStatus };
        if (JSON.stringify(beforeConfig) !== JSON.stringify(afterConfig)) {
          locationLogs.push({
            actorId: user._id,
            actorRole: user.roleCode,
            majorFeature: "WAREHOUSE_LAYOUT",
            subFeature: "LOCATION",
            action: before ? "UPDATE_BIN" : "CREATE_BIN",
            targetCollection: "warehouse_locations",
            targetId: bin.id,
            targetCode: bin.locationCode,
            beforeSnapshot: beforeConfig,
            afterSnapshot: afterConfig,
          });
        }
      }
      // Quản lý và nhân viên đã được giao kho nguyên phụ liệu sẽ được thừa hưởng các ô thuộc khu
      // nguyên phụ liệu mới công bố (để công việc xếp kệ vẫn hiển thị); tài khoản chỉ thuộc kho thành phẩm
      // giữ nguyên phạm vi cũ.
      // UC-024 - [QUẢN LÝ KHU KHO] Xét mọi khu có loại kho nguyên phụ liệu.
      const rawBinIds = draft.bins
        .filter((bin) =>
          draft.racks.some(
            (rack) =>
              id(rack.id) === id(bin.rackId) &&
              zoneTypeOf(draft, rack.zoneCode) === "RAW_MATERIAL",
          ),
        )
        .map((bin) => bin.id);
      if (rawBinIds.length) {
        // Vị trí nguyên phụ liệu ngừng hoạt động vẫn được tính: tài khoản cũ từng được gán phạm vi theo chúng.
        const rawAccessIds = await WarehouseLocation.distinct("_id", {
          warehouseType: "RAW_MATERIAL",
          isDeleted: { $ne: true },
        }).session(session);
        await User.updateMany(
          {
            roleCode: { $in: ["WAREHOUSE_MANAGER", "WAREHOUSE_STAFF"] },
            warehouseIds: { $in: rawAccessIds },
          },
          { $addToSet: { warehouseIds: { $each: rawBinIds } } },
          { session },
        );
      }
      const updated = await WarehouseLayout.updateOne(
        {
          _id: layout._id,
          activeVersion: layout.activeVersion,
          draftVersion: layout.draftVersion,
        },
        {
          $set: {
            active: draft,
            publishedByUserId: user._id,
            publishedAt: new Date(),
            updatedByUserId: user._id,
            draft: null,
            draftBaseVersion: null,
          },
          $inc: { activeVersion: 1, draftVersion: 1 },
        },
        { session },
      );
      if (!updated.modifiedCount) fail("VERSION_CONFLICT", "Sơ đồ đã thay đổi");
      await audit(
        user,
        "PUBLISH",
        layout,
        { version: layout.activeVersion },
        { version: layout.activeVersion + 1, bins: draft.bins.length },
        session,
      );
      if (locationLogs.length)
        await SystemLog.create(locationLogs, { session, ordered: true });
      result = { activeVersion: layout.activeVersion + 1 };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/** UC-022 - Sơ đồ kho kèm mọi ô kệ của các kho và mức chứa hiện tại, dùng cho trang sơ đồ kho. */
export async function getLayoutOverview() {
  return {
    layout: await getLayout(),
    locations: await WarehouseLocation.find({
      // UC-022 - [QUẢN LÝ KHU KHO] Lấy cả ô kệ của khu hàng lỗi
      warehouseType: { $in: ZONE_WAREHOUSE_TYPES },
      layoutBin: true,
      isDeleted: { $ne: true },
    })
      .select(
        "locationCode maxCapacity currentOccupancy plannedReservedQty capacityUnit status",
      )
      .lean(),
  };
}

/** Danh sách mã SKU đang hoạt động để cấu hình ô. */
export async function listLayoutSkus() {
  return {
    skus: await Sku.find({ isActive: true, isDeleted: { $ne: true } })
      .select("skuCode")
      .sort({ skuCode: 1 })
      .lean(),
  };
}
