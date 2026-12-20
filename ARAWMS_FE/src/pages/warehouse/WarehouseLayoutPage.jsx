/*
 * File: WarehouseLayoutPage.jsx
 * Author: Duy Anh
 * Date: 2026-10-27
 * Mô tả: UC-022, UC-023, UC-024 - Liệt kê kệ theo khu vực kho và hiển thị tồn hiện tại hoặc cấu hình ở bảng bên. Quản lý xem được barcode sản phẩm và hàng chờ xếp của từng ô.
 * UC-023, UC-024 - [QUẢN LÝ KHU KHO] Quản lý khu của sơ đồ kho:
 * quản lý thêm khu (UC-023), sửa và xóa khu (UC-024) trong bản nháp. Mỗi khu chọn thuộc kho nguyên phụ liệu,
 * kho thành phẩm hoặc kho hàng lỗi; danh sách khu và quy tắc sức chứa của kệ / ô đều đi theo loại kho của khu.
 */
import { useEffect, useRef, useState } from "react";
import { warehouseLayoutService as api } from "../../services/warehouseLayoutService";
import WarehouseRackContents from "../../components/warehouse/WarehouseRackContents";
import { MATERIAL_UNIT_OPTIONS } from "../../utils/materialUnits";
import "../../styles/warehouseLayout.css";
import { toId as id } from "../../utils/warehouseFormat";
// Khung căn lề chuẩn của trang kho (lề theo tỷ lệ màn hình, rộng tối đa 1440px)
import { PAGE_CONTAINER_STYLE } from '../../utils/pageLayout';
import {
  writeLocationLabel,
  writeLocationLabels,
} from "../../utils/locationLabelPrint";
import WarehousePageTitle from '../../components/warehouse/WarehousePageTitle';

// Khu mặc định khi sơ đồ chưa có khu nào
const defaultZones = [
  { code: "A", name: "Kho nguyên phụ liệu", type: "WORK", warehouseType: "RAW_MATERIAL", status: "ACTIVE" },
  { code: "B", name: "Kho thành phẩm", type: "STORAGE", warehouseType: "FINISHED_GOODS", status: "ACTIVE" },
];

/* ---------- UC-023, UC-024 - [QUẢN LÝ KHU KHO] Loại kho của khu ---------- */
// Các loại kho một khu có thể thuộc về; className dùng lại màu khu A (nguyên phụ liệu) / B (thành phẩm) cũ.
const WAREHOUSE_TYPE_OPTIONS = [
  { value: "RAW_MATERIAL", label: "Kho nguyên phụ liệu", className: "layout-area-a" },
  { value: "FINISHED_GOODS", label: "Kho thành phẩm", className: "layout-area-b" },
  { value: "DEFECT_QUARANTINE", label: "Kho hàng lỗi", className: "layout-area-defect" },
];
/** UC-022 - [QUẢN LÝ KHU KHO] Loại kho của khu; khu chưa lưu loại kho thì khu "A" là nguyên phụ liệu, còn lại là thành phẩm. */
const zoneWarehouseType = (zone) =>
  WAREHOUSE_TYPE_OPTIONS.some((option) => option.value === zone?.warehouseType)
    ? zone.warehouseType
    : zone?.code === "A"
      ? "RAW_MATERIAL"
      : "FINISHED_GOODS";
/** UC-022 - [QUẢN LÝ KHU KHO] Thông tin hiển thị (nhãn, màu) của loại kho. */
const warehouseTypeInfo = (value) =>
  WAREHOUSE_TYPE_OPTIONS.find((option) => option.value === value) || WAREHOUSE_TYPE_OPTIONS[1];
// UC-023 - [QUẢN LÝ KHU KHO] Form khu trống khi thêm khu mới
const emptyZone = { code: "", name: "", warehouseType: "FINISHED_GOODS", status: "ACTIVE", note: "" };

const emptyRack = {
  code: "",
  name: "",
  zoneCode: "",
  floors: 3,
  binsPerFloor: 1,
  capacityPerBin: 0,
  capacityUnit: "PIECE",
  status: "ACTIVE",
};
const rawUnits = MATERIAL_UNIT_OPTIONS.map(({ value, label }) => ({
  value,
  label,
}));
// Lấy thông báo lỗi từ response
const errorText = (error) => error.response?.data?.message || error.message;
// Các trường của form kệ
const rackFields = (rack) => ({
  code: rack.code,
  name: rack.name,
  zoneCode: rack.zoneCode,
  floors: rack.floors,
  binsPerFloor: rack.binsPerFloor,
  status: rack.status,
});
// Kiểm tra thông tin kệ hợp lệ (mã, số tầng, số ô, sức chứa...)
// UC-023, UC-024 - [QUẢN LÝ KHU KHO] materialUnits = true khi khu của kệ là nguyên phụ liệu / hàng lỗi (sức chứa số thực theo đơn vị)
const validRack = (rack, materialUnits) =>
  /^[A-Z0-9_-]+$/.test(
    String(rack.code || "")
      .trim()
      .toUpperCase(),
  ) &&
  String(rack.name || "").trim() &&
  Number.isInteger(Number(rack.floors)) &&
  Number(rack.floors) >= 1 &&
  Number(rack.floors) <= 12 &&
  Number.isInteger(Number(rack.binsPerFloor)) &&
  Number(rack.binsPerFloor) >= 1 &&
  Number(rack.binsPerFloor) <= 20 &&
  Number(rack.floors) * Number(rack.binsPerFloor) <= 120 &&
  (!rack.capacityPerBin ||
    (materialUnits
      ? Number.isFinite(Number(rack.capacityPerBin)) &&
        Number(rack.capacityPerBin) <= 100000000
      : Number.isSafeInteger(Number(rack.capacityPerBin)))) &&
  Number(rack.capacityPerBin || 0) >= 0;

// So sánh hai ô có cùng cấu hình không
const sameBin = (a, b) =>
  Number(a.capacity) === Number(b.capacity) &&
  a.status === b.status &&
  (a.capacityUnit || "PIECE") === (b.capacityUnit || "PIECE");
// Nhãn hiển thị của kệ (khu-mã)
const rackLabel = (rack) => `${rack.zoneCode}-${rack.code}`;
/** UC-024 - So sánh bản nháp với sơ đồ đang áp dụng để quản lý thấy "Áp dụng sơ đồ" sẽ thay đổi những gì. */
const compareDraft = (layout) => {
  const draft = layout?.draft;
  if (!draft) return null;
  const activeRacks = new Map(
    (layout.active?.racks || []).map((rack) => [id(rack.id), rack]),
  );
  const activeBins = new Map(
    (layout.active?.bins || []).map((bin) => [id(bin.id), bin]),
  );
  const draftRackIds = new Set(draft.racks.map((rack) => id(rack.id)));
  const draftBinIds = new Set(draft.bins.map((bin) => id(bin.id)));
  // Ô có thay đổi so với sơ đồ đang áp dụng không
  const binChanged = (bin) =>
    !activeBins.has(id(bin.id)) || !sameBin(activeBins.get(id(bin.id)), bin);
  const added = draft.racks.filter((rack) => !activeRacks.has(id(rack.id)));
  const removed = (layout.active?.racks || []).filter(
    (rack) => !draftRackIds.has(id(rack.id)),
  );
  const edited = draft.racks.filter((rack) => {
    const before = activeRacks.get(id(rack.id));
    return (
      before &&
      (before.name !== rack.name ||
        before.status !== rack.status ||
        before.floors !== rack.floors ||
        before.binsPerFloor !== rack.binsPerFloor ||
        draft.bins.some(
          (bin) => id(bin.rackId) === id(rack.id) && binChanged(bin),
        ) ||
        (layout.active?.bins || []).some(
          (bin) =>
            id(bin.rackId) === id(rack.id) && !draftBinIds.has(id(bin.id)),
        ))
    );
  });
  const newBins = draft.bins.filter(
    (bin) => !activeBins.has(id(bin.id)),
  ).length;
  const removedBins = (layout.active?.bins || []).filter(
    (bin) => !draftBinIds.has(id(bin.id)),
  ).length;
  const changedBins = draft.bins.filter(
    (bin) => activeBins.has(id(bin.id)) && binChanged(bin),
  ).length;
  // UC-024 - [QUẢN LÝ KHU KHO] So sánh khu: khu thêm mới, khu bị xóa, khu đổi tên / trạng thái / loại kho / ghi chú
  const activeZones = new Map((layout.active?.zones || []).map((zone) => [zone.code, zone]));
  const draftZoneCodes = new Set((draft.zones || []).map((zone) => zone.code));
  const addedZones = (draft.zones || []).filter((zone) => !activeZones.has(zone.code)).map((zone) => zone.code);
  const removedZones = (layout.active?.zones || [])
    .filter((zone) => !draftZoneCodes.has(zone.code)).map((zone) => zone.code);
  const editedZones = (draft.zones || []).filter((zone) => {
    const before = activeZones.get(zone.code);
    return before && (before.name !== zone.name || before.status !== zone.status ||
      zoneWarehouseType(before) !== zoneWarehouseType(zone) || (before.note || "") !== (zone.note || ""));
  }).map((zone) => zone.code);
  return {
    addedZones,
    removedZones,
    editedZones,
    added: added.map(rackLabel),
    removed: removed.map(rackLabel),
    edited: edited.map(rackLabel),
    addedIds: new Set(added.map((rack) => id(rack.id))),
    editedIds: new Set(edited.map((rack) => id(rack.id))),
    newBins,
    removedBins,
    changedBins,
    hasChanges: Boolean(
      // UC-024 - [QUẢN LÝ KHU KHO] Thay đổi khu cũng tính là có thay đổi để được áp dụng sơ đồ
      addedZones.length ||
      removedZones.length ||
      editedZones.length ||
      added.length ||
      removed.length ||
      edited.length ||
      newBins ||
      removedBins ||
      changedBins,
    ),
  };
};

/** Trang cấu hình vị trí kho (sơ đồ kệ / ô) của Quản lý kho. */
export default function WarehouseLayoutPage() {
  const detailRef = useRef(null);
  const [layout, setLayout] = useState(null);
  // Khi có bản nháp, quản lý có thể chuyển qua lại giữa bản nháp và sơ đồ đang dùng.
  const [view, setView] = useState("draft");
  const [locations, setLocations] = useState([]);
  const [capabilities, setCapabilities] = useState({});
  const [selectedRackId, setSelectedRackId] = useState("");
  const [adding, setAdding] = useState(false);
  const [rackForm, setRackForm] = useState(emptyRack);
  const [binForms, setBinForms] = useState([]);
  const [openFloor, setOpenFloor] = useState(1);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [panelTab, setPanelTab] = useState("contents");
  // UC-022 - [QUẢN LÝ KHU KHO] Ô tìm kiếm và bộ lọc trạng thái kệ theo từng mã khu (khu thêm động nên dùng object theo mã)
  const [search, setSearch] = useState({});
  const [statusFilter, setStatusFilter] = useState({});
  // UC-023, UC-024 - [QUẢN LÝ KHU KHO] Form thêm / sửa khu đang mở: null hoặc { mode: "add" | "edit", ...khu }
  const [zoneForm, setZoneForm] = useState(null);
  const [showLabels, setShowLabels] = useState(false);
  const [selectedLabels, setSelectedLabels] = useState([]);

  const draft = layout?.draft || null;
  const showingDraft = Boolean(draft) && view === "draft";
  const snapshot = showingDraft
    ? draft
    : layout?.activeVersion
      ? layout.active
      : null;
  const zones = snapshot?.zones?.length ? snapshot.zones : defaultZones;
  const racks = snapshot?.racks || [];
  const bins = snapshot?.bins || [];
  const draftChanges = compareDraft(layout);
  const draftStale =
    Boolean(draft) && layout.draftBaseVersion !== layout.activeVersion;
  // UC-022 - [QUẢN LÝ KHU KHO] Tra khu theo mã và loại kho của khu đó trên sơ đồ đang hiển thị
  const zoneOf = (code) => zones.find((zone) => zone.code === code);
  const zoneTypeOf = (code) => zoneWarehouseType(zoneOf(code) || { code });
  // UC-023, UC-024 - [QUẢN LÝ KHU KHO] Khu nguyên phụ liệu / hàng lỗi: ô có đơn vị sức chứa và cho số thực; khu thành phẩm: chiếc
  const materialUnits = (code) => zoneTypeOf(code) !== "FINISHED_GOODS";
  // UC-023, UC-024 - [QUẢN LÝ KHU KHO] Kệ đang mở trong bảng bên có thuộc khu dùng đơn vị sức chứa riêng không
  const rackRaw = materialUnits(rackForm.zoneCode);

  // Hiển thị thông báo thành công / lỗi
  const notify = (text, type = "success") =>
    setToast({ text, type, key: Date.now() });
  const setError = (text) => {
    if (text) notify(text, "error");
  };
  const setMessage = (text) => {
    if (text) notify(text);
  };
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Thực hiện thao tác đang chờ xác nhận trong hộp thoại
  const confirmAction = async () => {
    if (!confirmation || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmation.run();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setConfirmBusy(false);
      setConfirmation(null);
    }
  };
  // Hỏi xác nhận trước khi bỏ các thay đổi chưa lưu
  const confirmDiscard = () =>
    setConfirmation({
      title: "Bỏ thay đổi chưa lưu",
      message: "Đóng phần chi tiết và bỏ các thay đổi chưa lưu?",
      label: "Xác nhận bỏ thay đổi",
      run: cancel,
    });

  // UC-022 - Xem vị trí kho
  // Tải và hiển thị sơ đồ kho (kệ, ô, mức chứa)
  const load = async (selectRackId = "") => {
    const layoutResponse = await api.layout();
    const next = layoutResponse.data.layout;
    const nextSnapshot =
      next.draft || (next.activeVersion ? next.active : null);
    const nextRacks = nextSnapshot?.racks || [];
    const nextBins = nextSnapshot?.bins || [];
    setLayout(next);
    setView("draft");
    setLocations(layoutResponse.data.locations || []);
    setCapabilities(layoutResponse.data.capabilities || {});
    // UC-022 - [QUẢN LÝ KHU KHO] Mặc định chọn kệ đầu tiên của khu thành phẩm
    const nextZones = nextSnapshot?.zones?.length ? nextSnapshot.zones : defaultZones;
    const finishedZoneCodes = new Set(
      nextZones.filter((zone) => zoneWarehouseType(zone) === "FINISHED_GOODS").map((zone) => zone.code),
    );
    const selected =
      nextRacks.find((rack) => id(rack.id) === selectRackId) ||
      (!selectRackId ? nextRacks.find((rack) => finishedZoneCodes.has(rack.zoneCode)) : null);
    if (selected) {
      const nextSelectedId = id(selected.id);
      setSelectedRackId(nextSelectedId);
      setRackForm(rackFields(selected));
      setBinForms(nextBins.filter((bin) => id(bin.rackId) === nextSelectedId));
      setOpenFloor(1);
      setPanelTab(
        next.active?.racks?.some((rack) => id(rack.id) === nextSelectedId)
          ? "contents"
          : "config",
      );
    } else {
      setSelectedRackId("");
      setRackForm(emptyRack);
      setBinForms([]);
    }
    setAdding(false);
  };

  useEffect(() => {
    load().catch((err) => setError(errorText(err)));
  }, []);
  useEffect(() => {
    // Tải lại sơ đồ khi có thay đổi tồn kho
    const refresh = (event) => {
      if (event.detail?.warehouseType === "FINISHED_GOODS")
        load().catch((err) => setError(errorText(err)));
    };
    window.addEventListener("arawms-putaway-realtime", refresh);
    return () => window.removeEventListener("arawms-putaway-realtime", refresh);
  }, []);

  // UC-022 - Chọn kệ để xem chi tiết kệ đó
  const selectRack = (rack) => {
    setAdding(false);
    setSelectedRackId(id(rack.id));
    setRackForm(rackFields(rack));
    setBinForms(bins.filter((bin) => id(bin.rackId) === id(rack.id)));
    setOpenFloor(1);
    setPanelTab(
      layout?.active?.racks?.some((item) => id(item.id) === id(rack.id))
        ? "contents"
        : "config",
    );
    setError("");
    setMessage("");
    requestAnimationFrame(() =>
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  // UC-023 - Bắt đầu thêm kệ vào khu
  const startAdding = (zoneCode) => {
    setAdding(true);
    setSelectedRackId("");
    setRackForm({ ...emptyRack, zoneCode });
    setBinForms([]);
    setPanelTab("config");
    setError("");
    setMessage("");
    requestAnimationFrame(() =>
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  // Hủy thao tác thêm kệ
  const cancel = () => {
    setAdding(false);
    setSelectedRackId("");
    setRackForm({ ...emptyRack });
    setBinForms([]);
    setError("");
    setMessage("");
  };
  // UC-024 - Sửa cấu hình một ô trong form kệ
  const editBin = (binId, change) =>
    setBinForms((current) =>
      current.map((bin) =>
        id(bin.id) === binId ? { ...bin, ...change } : bin,
      ),
    );

  // UC-023, UC-024 - Kiểm tra thông tin kệ (validRack) rồi thêm / cập nhật kệ trong bản nháp (backend layout.service)
  const save = async () => {
    if (!validRack(rackForm, rackRaw)) {
      setError("Mã, tên, số tầng hoặc số ô của kệ không hợp lệ.");
      return;
    }
    const rackCode = String(rackForm.code).trim().toUpperCase();
    if (
      adding &&
      racks.some(
        (rack) => rack.zoneCode === rackForm.zoneCode && rack.code === rackCode,
      )
    ) {
      setError(`Mã kệ ${rackForm.zoneCode}-${rackCode} đã tồn tại.`);
      return;
    }
    for (const bin of binForms) {
      const location = locations.find((item) => id(item) === id(bin.id));
      const minimum =
        Number(location?.currentOccupancy || 0) +
        Number(location?.plannedReservedQty || 0);
      const validCapacity =
        rackRaw
          ? Number.isFinite(Number(bin.capacity)) &&
            Number(bin.capacity) <= 100000000
          : Number.isSafeInteger(Number(bin.capacity));
      if (!validCapacity || Number(bin.capacity) < minimum) {
        setError(`Ô ${bin.locationCode} cần sức chứa tối thiểu ${minimum}.`);
        return;
      }
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let current = await openCurrentDraft("lưu"); // lưu bản nháp mới nhất
      if (!current.draft.zones.length) {
        current = (
          await api.saveDraft({
            version: current.draftVersion,
            zones: defaultZones,
          })
        ).data.layout;
      }
      let savedRackId = selectedRackId;
      if (adding) {
        if (
          current.draft.racks.some(
            (rack) =>
              rack.zoneCode === rackForm.zoneCode && rack.code === rackCode,
          )
        ) {
          throw new Error(`Mã kệ ${rackForm.zoneCode}-${rackCode} đã tồn tại.`);
        }
        current = (
          await api.addRack({
            // Nếu bản nháp là mới nhất thì gọi addRack
            version: current.draftVersion,
            zoneCode: rackForm.zoneCode,
            code: rackCode,
            name: rackForm.name.trim(),
            floors: Number(rackForm.floors),
            binsPerFloor: Number(rackForm.binsPerFloor),
            capacityPerBin: Number(rackForm.capacityPerBin || 0),
            // UC-023 - [QUẢN LÝ KHU KHO] Chỉ gửi đơn vị sức chứa khi khu là nguyên phụ liệu / hàng lỗi
            ...(rackRaw
              ? { capacityUnit: rackForm.capacityUnit }
              : {}),
          })
        ).data.layout;
        savedRackId = id(
          current.draft.racks.find(
            (rack) =>
              rack.zoneCode === rackForm.zoneCode && rack.code === rackCode,
          )?.id,
        );
      } else {
        const stored = current.draft.racks.find(
          (rack) => id(rack.id) === selectedRackId,
        );
        if (!stored) throw new Error("Kệ đã thay đổi. Hãy tải lại trang.");
        if (
          stored.floors !== Number(rackForm.floors) ||
          stored.binsPerFloor !== Number(rackForm.binsPerFloor)
        ) {
          current = (
            await api.resizeRack(selectedRackId, {
              version: current.draftVersion,
              floors: Number(rackForm.floors),
              binsPerFloor: Number(rackForm.binsPerFloor),
            })
          ).data.layout;
        }
        const storedBins = new Map(
          current.draft.bins.map((bin) => [id(bin.id), bin]),
        );
        const changes = binForms
          .filter((bin) => {
            const storedBin = storedBins.get(id(bin.id));
            return (
              storedBin &&
              (storedBin.capacity !== Number(bin.capacity) ||
                (rackRaw &&
                  (storedBin.capacityUnit || "PIECE") !== bin.capacityUnit) ||
                storedBin.status !== bin.status)
            );
          })
          .map((bin) => ({
            id: bin.id,
            capacity: Number(bin.capacity),
            ...(rackRaw
              ? { capacityUnit: bin.capacityUnit || "PIECE" }
              : {}),
            status: bin.status,
          }));
        const rackChanges =
          stored.name !== rackForm.name.trim() ||
          stored.status !== rackForm.status
            ? [
                {
                  id: selectedRackId,
                  name: rackForm.name.trim(),
                  status: rackForm.status,
                },
              ]
            : [];
        if (rackChanges.length || changes.length)
          current = (
            await api.saveDraft({
              version: current.draftVersion,
              racks: rackChanges,
              bins: changes,
            })
          ).data.layout;
      }
      // Thay đổi chỉ nằm trong bản nháp; kho chỉ thực sự đổi khi quản lý áp dụng bản nháp.
      const wasAdding = adding;
      await load(savedRackId);
      setMessage(
        wasAdding
          ? `Đã thêm kệ ${rackForm.zoneCode}-${rackCode} vào bản nháp. Bấm "Áp dụng sơ đồ" để đưa vào sử dụng.`
          : 'Đã lưu thay đổi vào bản nháp. Bấm "Áp dụng sơ đồ" để đưa vào sử dụng.',
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** Mở (hoặc dùng lại) bản nháp và từ chối sửa khi đã có sơ đồ mới hơn hoặc bản nháp của quản lý khác. */
  const openCurrentDraft = async (action) => {
    const current = (await api.openDraft()).data.layout;
    const expectedDraftVersion = layout?.draft
      ? layout.draftVersion
      : (layout?.draftVersion || 0) + 1;
    if (
      current.activeVersion !== layout?.activeVersion ||
      current.draftVersion !== expectedDraftVersion ||
      current.draftBaseVersion !== current.activeVersion
    ) {
      throw new Error(
        `Sơ đồ hoặc bản nháp đã thay đổi. Hãy tải lại trang trước khi ${action}.`,
      );
    }
    return current;
  };

  // UC-024 - Bỏ kệ khỏi bản nháp
  const removeRack = async () => {
    if (!selectedRackId || busy) return;
    setBusy(true);
    try {
      const current = await openCurrentDraft("xóa kệ");
      await api.removeRack(selectedRackId, current.draftVersion);
      await load();
      setMessage(
        `Đã bỏ kệ ${rackForm.zoneCode}-${rackForm.code} khỏi bản nháp. Kệ chỉ bị xóa khỏi kho khi áp dụng sơ đồ.`,
      );
    } catch (err) {
      setError(errorText(err));
      await load(selectedRackId).catch((loadError) =>
        setError(errorText(loadError)),
      );
    } finally {
      setBusy(false);
    }
  };

  /* ---------- UC-023, UC-024 - [QUẢN LÝ KHU KHO] Thêm / sửa / xóa khu ---------- */

  // UC-023 - [QUẢN LÝ KHU KHO] Mở form thêm khu mới (mặc định thuộc kho thành phẩm)
  const startAddZone = () => setZoneForm({ mode: "add", ...emptyZone });
  // UC-024 - [QUẢN LÝ KHU KHO] Mở form sửa khu với thông tin hiện tại của khu
  const startEditZone = (zone) =>
    setZoneForm({
      mode: "edit",
      code: zone.code,
      name: zone.name || "",
      warehouseType: zoneWarehouseType(zone),
      status: zone.status || "ACTIVE",
      note: zone.note || "",
    });

  /**
   * UC-023, UC-024 - [QUẢN LÝ KHU KHO] Lưu form khu vào bản nháp.
   * Kiểm tra mã khu (thêm mới) và tên khu ở giao diện, mở bản nháp mới nhất rồi gọi API thêm hoặc sửa khu;
   * backend kiểm tra lại mã trùng, loại kho và chặn ngừng dùng khu còn hàng. Thành công thì tải lại sơ đồ.
   */
  const saveZone = async () => {
    if (!zoneForm || busy) return;
    const code = String(zoneForm.code || "").trim().toUpperCase();
    const name = String(zoneForm.name || "").trim();
    if (zoneForm.mode === "add" && !/^[A-Z0-9_-]{1,32}$/.test(code)) {
      setError("Mã khu chỉ gồm chữ in hoa không dấu, số, - hoặc _ (tối đa 32 ký tự).");
      return;
    }
    if (!name) {
      setError("Hãy nhập tên khu.");
      return;
    }
    if (zoneForm.mode === "add" && zones.some((zone) => zone.code === code)) {
      setError(`Mã khu ${code} đã tồn tại.`);
      return;
    }
    setBusy(true);
    try {
      let current = await openCurrentDraft(zoneForm.mode === "add" ? "thêm khu" : "sửa khu");
      // UC-023, UC-024 - Bản nháp chưa có khu nào thì lưu 2 khu mặc định (A, B) vào bản nháp trước khi thêm / sửa khu
      if (!current.draft.zones.length)
        current = (await api.saveDraft({ version: current.draftVersion, zones: defaultZones })).data.layout;
      const payload = { version: current.draftVersion, name, warehouseType: zoneForm.warehouseType, note: zoneForm.note };
      if (zoneForm.mode === "add") await api.addZone({ ...payload, code });
      else await api.updateZone(code, { ...payload, status: zoneForm.status });
      await load(selectedRackId);
      setZoneForm(null);
      setMessage(
        `${zoneForm.mode === "add" ? "Đã thêm" : "Đã lưu thay đổi của"} khu ${code} vào bản nháp. Bấm "Áp dụng sơ đồ" để đưa vào sử dụng.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /**
   * UC-024 - [QUẢN LÝ KHU KHO] Xóa khu khỏi bản nháp. Chỉ thực hiện được khi khu không còn kệ
   * (giao diện đã khóa nút, backend kiểm tra lại). Khu chỉ biến mất khỏi kho khi áp dụng sơ đồ.
   */
  const removeZone = async (code) => {
    setBusy(true);
    try {
      let current = await openCurrentDraft("xóa khu");
      // UC-024 - [QUẢN LÝ KHU KHO] Bản nháp chưa có khu nào thì lưu 2 khu mặc định (A, B) vào bản nháp trước
      // rồi mới xóa khu đã chọn.
      if (!current.draft.zones.length)
        current = (await api.saveDraft({ version: current.draftVersion, zones: defaultZones })).data.layout;
      await api.removeZone(code, current.draftVersion);
      await load();
      setZoneForm(null);
      setMessage(`Đã xóa khu ${code} khỏi bản nháp. Khu chỉ bị xóa khỏi kho khi áp dụng sơ đồ.`);
    } finally {
      setBusy(false);
    }
  };

  // Chuyển giữa xem bản nháp và sơ đồ đang dùng
  const switchView = (next) => {
    setView(next);
    cancel();
  };
  // UC-024 - Bắt đầu chỉnh sửa (mở bản nháp)
  const startDraft = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.openDraft();
      await load(selectedRackId);
      setMessage(
        'Đã mở bản nháp. Thay đổi chỉ được áp dụng vào kho khi bấm "Áp dụng sơ đồ".',
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // UC-024 - Kiểm tra bản nháp hợp lệ
  const checkDraft = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const check = await api.validate();
      if (check.data.errors.length)
        setError(`Bản nháp chưa hợp lệ: ${check.data.errors.join("; ")}`);
      else setMessage("Bản nháp hợp lệ, có thể áp dụng sơ đồ.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // UC-024 - Áp dụng (công bố) bản nháp
  const applyDraft = async () => {
    try {
      const check = await api.validate();
      if (check.data.errors.length)
        throw new Error(check.data.errors.join("; "));
      const result = await api.publish(layout.draftVersion);
      await load(selectedRackId);
      setMessage(
        `Đã áp dụng sơ đồ kho (phiên bản ${result.data.activeVersion}).`,
      );
    } catch (err) {
      await load(selectedRackId).catch(() => {});
      throw err;
    }
  };
  // Bỏ bản nháp
  const discardDraft = async () => {
    await api.resetDraft(layout.draftVersion);
    await load();
    setMessage("Đã hủy các thay đổi trong bản nháp.");
  };

  // In tem vị trí của một ô
  const printBin = async (bin) => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setError("Trình duyệt đã chặn cửa sổ in.");
      return;
    }
    printWindow.document.write("<p>Đang chuẩn bị tem vị trí...</p>");
    try {
      const [label, qrImage] = await Promise.all([
        api.label(id(bin.id)),
        api.labelQrImage(id(bin.id)),
      ]);
      // API client dùng chung đã tự lấy data từ response Axios; ảnh là một Blob.
      if (!(qrImage instanceof Blob))
        throw new Error("Không tải được ảnh QR vị trí.");
      const imageUrl = URL.createObjectURL(qrImage);
      try {
        await api.printIntent(id(bin.id));
        writeLocationLabel(printWindow, { ...label.data.bin, imageUrl });
        printWindow.onload = () => printWindow.print();
        printWindow.onafterprint = () => URL.revokeObjectURL(imageUrl);
      } catch (error) {
        URL.revokeObjectURL(imageUrl);
        throw error;
      }
    } catch (err) {
      printWindow.close();
      setError(errorText(err));
    }
  };

  // In tem các ô được chọn
  const printSelectedLabels = async () => {
    if (!selectedLabels.length) {
      setError("Hãy chọn ít nhất một ô để in tem.");
      return;
    }
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setError("Trình duyệt đã chặn cửa sổ in.");
      return;
    }
    printWindow.document.write("<p>Đang chuẩn bị tem vị trí...</p>");
    setBusy(true);
    setError("");
    const imageUrls = [];
    try {
      const labels = [];
      for (const binId of selectedLabels) {
        const [label, image] = await Promise.all([
          api.label(binId),
          api.labelQrImage(binId),
        ]);
        if (!(image instanceof Blob))
          throw new Error("Không tải được ảnh QR vị trí.");
        const imageUrl = URL.createObjectURL(image);
        imageUrls.push(imageUrl);
        await api.printIntent(binId);
        labels.push({ ...label.data.bin, imageUrl });
      }
      writeLocationLabels(printWindow, labels);
      printWindow.onload = () => printWindow.print();
      printWindow.onafterprint = () => imageUrls.forEach(URL.revokeObjectURL);
      setShowLabels(false);
    } catch (err) {
      printWindow.close();
      imageUrls.forEach(URL.revokeObjectURL);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const canEditLayout = capabilities["warehouse.layout.edit"] !== false;
  const canPublish = capabilities["warehouse.layout.publish"] !== false;
  // Chỉ sửa trên bản nháp; sơ đồ đang dùng là chỉ đọc khi đang có bản nháp.
  const canEdit = canEditLayout && !(draft && view === "active");
  const canPrint = capabilities["warehouse.location.barcode.print"] !== false;
  const activeRackIds = new Set(
    (layout?.active?.racks || []).map((rack) => id(rack.id)),
  );
  const activeBinIds = new Set(
    (layout?.active?.bins || []).map((bin) => id(bin.id)),
  );
  // UC-022 - [QUẢN LÝ KHU KHO] Kệ của từng khu
  const racksOfZone = (code) => racks.filter((rack) => rack.zoneCode === code);
  const liveLocations = new Map(
    locations.map((location) => [id(location), location]),
  );
  // Tính các chỉ số của kệ (số ô, sức chứa, đang dùng, còn trống)
  const rackMetrics = (rack) => {
    const rackBins = bins.filter((bin) => id(bin.rackId) === id(rack.id));
    const actual = rackBins.reduce(
      (total, bin) =>
        total + Number(liveLocations.get(id(bin.id))?.currentOccupancy || 0),
      0,
    );
    const reserved = rackBins.reduce(
      (total, bin) =>
        total + Number(liveLocations.get(id(bin.id))?.plannedReservedQty || 0),
      0,
    );
    const occupied = rackBins.filter(
      (bin) => Number(liveLocations.get(id(bin.id))?.currentOccupancy || 0) > 0,
    ).length;
    const capacity = rackBins.reduce(
      (total, bin) => total + Number(bin.capacity || 0),
      0,
    );
    return {
      rackBins,
      actual,
      reserved,
      occupied,
      capacity,
      // UC-022 - [QUẢN LÝ KHU KHO] Khu dùng đơn vị riêng tính % theo số ô có hàng; khu thành phẩm tính theo số chiếc
      percent:
        materialUnits(rack.zoneCode)
          ? rackBins.length
            ? Math.round((occupied / rackBins.length) * 100)
            : 0
          : capacity
            ? Math.round(((actual + reserved) / capacity) * 100)
            : 0,
    };
  };
  // Danh sách kệ hiển thị của một khu (theo bộ lọc)
  const visibleRacks = (zoneRacks, zoneCode) =>
    zoneRacks.filter(
      (rack) =>
        `${zoneCode}-${rack.code} ${rack.name}`
          .toLocaleLowerCase("vi")
          .includes((search[zoneCode] || "").toLocaleLowerCase("vi")) &&
        (!statusFilter[zoneCode] || rack.status === statusFilter[zoneCode]),
    );
  // Vẽ nút đại diện cho một kệ trên sơ đồ
  const rackButton = (rack) => {
    const metrics = rackMetrics(rack);
    const badge =
      showingDraft &&
      draftChanges &&
      (draftChanges.addedIds.has(id(rack.id))
        ? "Mới"
        : draftChanges.editedIds.has(id(rack.id))
          ? "Đã sửa"
          : "");
    return (
      <button
        key={id(rack.id)}
        type="button"
        className={`layout-rack-card ${selectedRackId === id(rack.id) ? "selected" : ""}`}
        onClick={() => selectRack(rack)}
        aria-pressed={selectedRackId === id(rack.id)}
        aria-label={`Kệ ${rack.zoneCode}-${rack.code}, ${rack.name}, ${rack.floors} tầng, ${rack.binsPerFloor} ô mỗi tầng`}
      >
        <span className="layout-rack-top">
          <strong>
            {rack.zoneCode}-{rack.code}
            {badge && (
              <span
                className={`layout-draft-badge ${badge === "Mới" ? "new" : "edited"}`}
              >
                {badge}
              </span>
            )}
          </strong>
          <em>{rack.status === "ACTIVE" ? "Hoạt động" : "Ngừng dùng"}</em>
        </span>
        <span className="layout-rack-name">{rack.name}</span>
        <small>
          {rack.floors} tầng · {metrics.rackBins.length} ô
        </small>
        <span className="layout-rack-stats">
          <span>
            {materialUnits(rack.zoneCode)
              ? `${metrics.occupied}/${metrics.rackBins.length} ô có hàng`
              : `${metrics.actual} chiếc · ${metrics.reserved} chờ xếp`}
          </span>
          <span>{metrics.percent}%</span>
        </span>
        <span className="layout-progress">
          <span style={{ width: `${Math.min(metrics.percent, 100)}%` }} />
        </span>
      </button>
    );
  };

  /**
   * UC-022, UC-023, UC-024 - [QUẢN LÝ KHU KHO] Vẽ thẻ của một khu: tên khu + loại kho + số kệ,
   * nút "Thêm kệ" (UC-023) và "Sửa khu" (UC-024), ô tìm / lọc kệ, danh sách kệ và dòng tổng kết.
   * Màu thẻ theo loại kho; khu ngừng dùng hiện nhãn "Ngừng dùng" và không cho thêm kệ.
   */
  const zoneCard = (zone) => {
    const code = zone.code;
    const typeInfo = warehouseTypeInfo(zoneWarehouseType(zone));
    const zoneRacks = racksOfZone(code);
    const shown = visibleRacks(zoneRacks, code);
    const inactive = zone.status === "INACTIVE";
    return (
      <section
        key={code}
        className={`layout-zone-card ${typeInfo.className}`}
        aria-label={`Khu ${code} — ${zone.name}`}
      >
        <div className="layout-area-heading">
          <div>
            <strong>
              <i />
              Khu {code} — {zone.name} <small>{zoneRacks.length} kệ</small>
            </strong>
            <small className="layout-zone-type">
              {typeInfo.label}
              {inactive ? " · Ngừng dùng" : ""}
            </small>
          </div>
          {canEdit && (
            <div className="layout-zone-actions">
              <button type="button" onClick={() => startEditZone(zone)}>
                Sửa khu
              </button>
              {!inactive && (
                <button type="button" onClick={() => startAdding(code)}>
                  + Thêm kệ
                </button>
              )}
            </div>
          )}
        </div>
        <div className="layout-zone-toolbar">
          <input
            aria-label={`Tìm kệ khu ${code}`}
            placeholder={`Tìm mã hoặc tên kệ ${code}...`}
            value={search[code] || ""}
            onChange={(event) => setSearch({ ...search, [code]: event.target.value })}
          />
          <select
            aria-label={`Lọc trạng thái khu ${code}`}
            value={statusFilter[code] || ""}
            onChange={(event) => setStatusFilter({ ...statusFilter, [code]: event.target.value })}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="ACTIVE">Hoạt động</option>
            <option value="INACTIVE">Ngừng dùng</option>
          </select>
        </div>
        <div className="layout-rack-grid">
          {shown.map(rackButton)}
          {!shown.length && (
            <p className="layout-zone-empty">
              {zoneRacks.length ? "Không tìm thấy kệ phù hợp." : "Khu chưa có kệ."}
            </p>
          )}
        </div>
        <div className="layout-zone-summary">
          Hiển thị {shown.length}/{zoneRacks.length} kệ ·{" "}
          {materialUnits(code)
            ? "Sức chứa theo đơn vị từng ô"
            : `${zoneRacks.reduce((total, rack) => total + rackMetrics(rack).actual, 0)} chiếc thực tế`}
        </div>
      </section>
    );
  };

  return (
    <main
      className="warehouse-layout-page"
      style={PAGE_CONTAINER_STYLE}
    >
      <header className="wms-page-header">
        <div>
          <WarehousePageTitle icon="layout" eyebrow="VẬN HÀNH KHO / VỊ TRÍ KHO" title="Cấu hình vị trí kho" />
        </div>
        <div className="layout-header-actions">
          <button
            type="button"
            onClick={() => window.location.reload()}
            disabled={busy}
          >
            ↻ Làm mới
          </button>
          {canPrint && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                setSelectedLabels(
                  (layout?.active?.bins || []).map((bin) => id(bin.id)),
                );
                setShowLabels(true);
              }}
            >
              ▣ In tem vị trí
            </button>
          )}
        </div>
      </header>
      {canEditLayout && layout && (
        <section
          className={`layout-draft-bar ${draft ? "has-draft" : ""}`}
          aria-label="Bản nháp sơ đồ kho"
        >
          {!draft ? (
            <>
              <div className="layout-draft-info">
                <strong>
                  Sơ đồ đang áp dụng · phiên bản {layout.activeVersion || 0}
                </strong>
                <p>
                  Thêm, sửa hoặc xóa khu và kệ sẽ được lưu vào bản nháp. Kho chỉ thay
                  đổi khi bấm "Áp dụng sơ đồ".
                </p>
              </div>
              <div className="layout-draft-actions">
                <button type="button" disabled={busy} onClick={startDraft}>
                  Mở bản nháp
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="layout-draft-info">
                <strong>Đang có bản nháp · chưa áp dụng vào kho</strong>
                {draftStale ? (
                  <p className="layout-draft-warning">
                    Bản nháp được tạo từ sơ đồ cũ (sơ đồ đã được áp dụng lên
                    phiên bản {layout.activeVersion}). Hãy hủy bản nháp rồi làm
                    lại.
                  </p>
                ) : draftChanges?.hasChanges ? (
                  <ul className="layout-draft-summary">
                    {/* UC-023, UC-024 - [QUẢN LÝ KHU KHO] Tóm tắt khu thêm, sửa và xóa trong bản nháp */}
                    {!!draftChanges.addedZones.length && (
                      <li>
                        Thêm khu: <b>{draftChanges.addedZones.join(", ")}</b>
                      </li>
                    )}
                    {!!draftChanges.editedZones.length && (
                      <li>
                        Sửa khu: <b>{draftChanges.editedZones.join(", ")}</b>
                      </li>
                    )}
                    {!!draftChanges.removedZones.length && (
                      <li>
                        Xóa khu: <b>{draftChanges.removedZones.join(", ")}</b>
                      </li>
                    )}
                    {!!draftChanges.added.length && (
                      <li>
                        Thêm kệ: <b>{draftChanges.added.join(", ")}</b>
                      </li>
                    )}
                    {!!draftChanges.edited.length && (
                      <li>
                        Sửa kệ: <b>{draftChanges.edited.join(", ")}</b>
                      </li>
                    )}
                    {!!draftChanges.removed.length && (
                      <li>
                        Bỏ kệ: <b>{draftChanges.removed.join(", ")}</b>
                      </li>
                    )}
                    <li>
                      Ô mới: <b>{draftChanges.newBins}</b> · Ô bị bỏ:{" "}
                      <b>{draftChanges.removedBins}</b> · Ô thay đổi:{" "}
                      <b>{draftChanges.changedBins}</b>
                    </li>
                  </ul>
                ) : (
                  <p>Bản nháp chưa có thay đổi so với sơ đồ đang áp dụng.</p>
                )}
              </div>
              <div className="layout-draft-actions">
                <div
                  className="layout-view-toggle"
                  role="group"
                  aria-label="Chọn sơ đồ hiển thị"
                >
                  <button
                    type="button"
                    className={view === "draft" ? "active" : ""}
                    aria-pressed={view === "draft"}
                    onClick={() => switchView("draft")}
                  >
                    Bản nháp
                  </button>
                  <button
                    type="button"
                    className={view === "active" ? "active" : ""}
                    aria-pressed={view === "active"}
                    onClick={() => switchView("active")}
                  >
                    Sơ đồ đang áp dụng
                  </button>
                </div>
                <button type="button" disabled={busy} onClick={checkDraft}>
                  Kiểm tra
                </button>
                <button
                  type="button"
                  disabled={busy || (!draftChanges?.hasChanges && !draftStale)}
                  onClick={() =>
                    setConfirmation({
                      title: "Hủy bản nháp",
                      message:
                        "Bỏ toàn bộ thay đổi trong bản nháp và đưa bản nháp về giống sơ đồ đang áp dụng?",
                      label: "Xác nhận hủy bản nháp",
                      tone: "danger",
                      run: discardDraft,
                    })
                  }
                >
                  Hủy bản nháp
                </button>
                {canPublish && (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || draftStale || !draftChanges?.hasChanges}
                    onClick={() =>
                      setConfirmation({
                        title: "Áp dụng sơ đồ kho",
                        message: `Áp dụng bản nháp vào kho? ${
                          [
                            // UC-024 - [QUẢN LÝ KHU KHO] Nêu cả thay đổi khu trong câu xác nhận áp dụng
                            draftChanges.addedZones.length &&
                              `Thêm khu ${draftChanges.addedZones.join(", ")}`,
                            draftChanges.editedZones.length &&
                              `Sửa khu ${draftChanges.editedZones.join(", ")}`,
                            draftChanges.removedZones.length &&
                              `Xóa khu ${draftChanges.removedZones.join(", ")}`,
                            draftChanges.added.length &&
                              `Thêm kệ ${draftChanges.added.join(", ")}`,
                            draftChanges.edited.length &&
                              `Sửa kệ ${draftChanges.edited.join(", ")}`,
                            draftChanges.removed.length &&
                              `Bỏ kệ ${draftChanges.removed.join(", ")}`,
                          ]
                            .filter(Boolean)
                            .join("; ") ||
                          `Thay đổi ${draftChanges.changedBins} ô`
                        }. Nhân viên kho sẽ dùng sơ đồ mới ngay sau khi áp dụng.`,
                        label: "Xác nhận áp dụng",
                        run: applyDraft,
                      })
                    }
                  >
                    Áp dụng sơ đồ
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
      <div className="layout-workspace">
        <section className="layout-map-card" aria-label="Danh sách kệ theo khu">
          {/* UC-023 - [QUẢN LÝ KHU KHO] Nút thêm khu mới (chỉ hiện khi được sửa sơ đồ) */}
          {canEdit && (
            <div className="layout-zones-toolbar">
              <span>{zones.length} khu · {racks.length} kệ</span>
              <button type="button" onClick={startAddZone}>
                + Thêm khu
              </button>
            </div>
          )}
          {/* UC-022 - [QUẢN LÝ KHU KHO] Vẽ mọi khu của sơ đồ */}
          <div className="layout-zones">{zones.map(zoneCard)}</div>
        </section>
        <section
          className="layout-config-panel"
          aria-label="Chi tiết kệ"
          ref={detailRef}
        >
          {!adding && !selectedRackId && (
            <div className="layout-panel-empty">
              Chọn một kệ trong các khu để xem và cấu hình.
            </div>
          )}
          {(adding || selectedRackId) && (
            <>
              <div className="layout-panel-heading">
                <div>
                  <small>{adding ? "THÊM KỆ" : "CẤU HÌNH KỆ"}</small>
                  <h2>
                    {adding
                      ? `Kệ mới tại khu ${rackForm.zoneCode}`
                      : `${rackForm.zoneCode}-${rackForm.code} · ${rackForm.name}`}
                  </h2>
                  {/* UC-022 - [QUẢN LÝ KHU KHO] Tên khu và loại kho lấy theo khu của kệ */}
                  <p>
                    Khu {rackForm.zoneCode} — {zoneOf(rackForm.zoneCode)?.name || ""} ·{" "}
                    {warehouseTypeInfo(zoneTypeOf(rackForm.zoneCode)).label}
                  </p>
                </div>
                <div className="layout-detail-actions">
                  {!adding && canPrint && activeRackIds.has(selectedRackId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLabels(
                          (layout?.active?.bins || [])
                            .filter((bin) => id(bin.rackId) === selectedRackId)
                            .map((bin) => id(bin.id)),
                        );
                        setShowLabels(true);
                      }}
                    >
                      In tem kệ
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={confirmDiscard}
                    aria-label="Đóng chi tiết kệ"
                  >
                    Thu gọn
                  </button>
                </div>
              </div>
              {!adding && activeRackIds.has(selectedRackId) && (
                <div className="layout-panel-tabs">
                  <button
                    type="button"
                    className={panelTab === "contents" ? "active" : ""}
                    onClick={() => setPanelTab("contents")}
                  >
                    Hàng trong kệ
                  </button>
                  <button
                    type="button"
                    className={panelTab === "config" ? "active" : ""}
                    onClick={() => setPanelTab("config")}
                  >
                    Cấu hình
                  </button>
                </div>
              )}
              {!adding &&
                panelTab === "contents" &&
                activeRackIds.has(selectedRackId) && (
                  <WarehouseRackContents
                    key={selectedRackId}
                    rackId={selectedRackId}
                    notify={notify}
                    requestConfirm={setConfirmation}
                  />
                )}
              {(adding ||
                panelTab === "config" ||
                !activeRackIds.has(selectedRackId)) && (
                <>
                  <div className="layout-panel-fields">
                    <label>
                      Mã kệ
                      <input
                        value={rackForm.code}
                        disabled={!adding || busy}
                        onChange={(event) =>
                          setRackForm({
                            ...rackForm,
                            code: event.target.value.toUpperCase(),
                          })
                        }
                      />
                    </label>
                    <label>
                      Tên kệ
                      <input
                        value={rackForm.name}
                        disabled={!canEdit || busy}
                        onChange={(event) =>
                          setRackForm({ ...rackForm, name: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      Khu vực
                      <input
                        value={`${rackForm.zoneCode} · ${zoneOf(rackForm.zoneCode)?.name || ""} (${warehouseTypeInfo(zoneTypeOf(rackForm.zoneCode)).label})`}
                        disabled
                      />
                    </label>
                    <div className="layout-field-row">
                      <label>
                        Số tầng
                        <input
                          type="number"
                          min="1"
                          max="12"
                          value={rackForm.floors}
                          disabled={!canEdit || busy}
                          onChange={(event) =>
                            setRackForm({
                              ...rackForm,
                              floors: Number(event.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Ô mỗi tầng
                        <input
                          type="number"
                          min="1"
                          max="20"
                          value={rackForm.binsPerFloor}
                          disabled={!canEdit || busy}
                          onChange={(event) =>
                            setRackForm({
                              ...rackForm,
                              binsPerFloor: Number(event.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    {adding && (
                      <label>
                        Sức chứa mỗi ô{" "}
                        {!rackRaw ? "(chiếc)" : ""}
                        <input
                          type="number"
                          min="0"
                          max={
                            rackRaw ? "100000000" : undefined
                          }
                          step={rackRaw ? "any" : "1"}
                          value={rackForm.capacityPerBin}
                          disabled={!canEdit || busy}
                          onChange={(event) =>
                            setRackForm({
                              ...rackForm,
                              capacityPerBin: event.target.value,
                            })
                          }
                        />
                        <small>
                          Tổng sức chứa kệ:{" "}
                          {Number(rackForm.floors || 0) *
                            Number(rackForm.binsPerFloor || 0) *
                            Number(rackForm.capacityPerBin || 0)}{" "}
                          {!rackRaw
                            ? "chiếc"
                            : rawUnits.find(
                                (unit) => unit.value === rackForm.capacityUnit,
                              )?.label}
                        </small>
                      </label>
                    )}
                    {adding && rackRaw && (
                      <label>
                        Đơn vị sức chứa của ô
                        <select
                          value={rackForm.capacityUnit}
                          disabled={busy}
                          onChange={(event) =>
                            setRackForm({
                              ...rackForm,
                              capacityUnit: event.target.value,
                            })
                          }
                        >
                          {rawUnits.map((unit) => (
                            <option key={unit.value} value={unit.value}>
                              {unit.label}
                            </option>
                          ))}
                          {!rawUnits.some(
                            (unit) => unit.value === rackForm.capacityUnit,
                          ) && (
                            <option value={rackForm.capacityUnit}>
                              {rackForm.capacityUnit}
                            </option>
                          )}
                        </select>
                      </label>
                    )}
                    <label>
                      Trạng thái
                      <select
                        value={rackForm.status}
                        disabled={adding || !canEdit || busy}
                        onChange={(event) =>
                          setRackForm({
                            ...rackForm,
                            status: event.target.value,
                          })
                        }
                      >
                        <option value="ACTIVE">Hoạt động</option>
                        <option value="INACTIVE">Ngừng dùng</option>
                      </select>
                    </label>
                    {!adding && rackForm.status === "INACTIVE" && (
                      <p className="layout-rack-status-note">
                        Chỉ ngừng dùng khi kệ đã hết hàng và không còn hàng chờ
                        xếp. Hãy chuyển hàng sang kệ khác trước khi lưu. Trạng
                        thái riêng của từng ô được giữ để dùng lại khi mở kệ.
                      </p>
                    )}
                  </div>
                  {!adding && (
                    <div className="layout-floor-list">
                      <h3>Tầng và ô</h3>
                      {Array.from(
                        { length: Number(rackForm.floors) || 0 },
                        (_, index) => index + 1,
                      ).map((floor) => (
                        <div key={floor} className={`layout-floor-section${openFloor === floor ? " is-open" : ""}`}>
                          <button
                            type="button"
                            className="layout-floor-toggle"
                            onClick={() =>
                              setOpenFloor(openFloor === floor ? 0 : floor)
                            }
                          >
                            <span className="layout-floor-toggle-label">
                              <span className="layout-floor-badge">Tầng {floor}</span>
                              <small>{Number(rackForm.binsPerFloor) || 0} ô trong tầng</small>
                            </span>
                            <span className="layout-floor-toggle-sign">{openFloor === floor ? "−" : "+"}</span>
                          </button>
                          {openFloor === floor && (
                            <div className="layout-floor-bins">
                              {binForms
                                .filter(
                                  (bin) =>
                                    bin.floorNo === floor &&
                                    bin.binNo <= Number(rackForm.binsPerFloor),
                                )
                                .map((bin) => (
                                  <div
                                    key={id(bin.id)}
                                    className="layout-bin-editor"
                                  >
                                    <strong>
                                      Ô {bin.binNo} · {bin.locationCode}
                                    </strong>
                                    <label>
                                      Sức chứa{" "}
                                      {!rackRaw
                                        ? "(chiếc)"
                                        : ""}
                                      <input
                                        type="number"
                                        min="0"
                                        step={
                                          rackRaw
                                            ? "any"
                                            : "1"
                                        }
                                        value={bin.capacity}
                                        disabled={!canEdit || busy}
                                        onChange={(event) =>
                                          editBin(id(bin.id), {
                                            capacity: Number(
                                              event.target.value,
                                            ),
                                          })
                                        }
                                      />
                                    </label>
                                    {rackRaw && (
                                      <label>
                                        Đơn vị sức chứa
                                        <select
                                          value={bin.capacityUnit || "PIECE"}
                                          disabled={!canEdit || busy}
                                          onChange={(event) =>
                                            editBin(id(bin.id), {
                                              capacityUnit: event.target.value,
                                            })
                                          }
                                        >
                                          {rawUnits.map((unit) => (
                                            <option
                                              key={unit.value}
                                              value={unit.value}
                                            >
                                              {unit.label}
                                            </option>
                                          ))}
                                          {!rawUnits.some(
                                            (unit) =>
                                              unit.value ===
                                              (bin.capacityUnit || "PIECE"),
                                          ) && (
                                            <option value={bin.capacityUnit}>
                                              {bin.capacityUnit}
                                            </option>
                                          )}
                                        </select>
                                      </label>
                                    )}
                                    <label>
                                      Trạng thái ô
                                      <select
                                        value={bin.status}
                                        disabled={!canEdit || busy}
                                        onChange={(event) =>
                                          editBin(id(bin.id), {
                                            status: event.target.value,
                                          })
                                        }
                                      >
                                        <option value="ACTIVE">
                                          Hoạt động
                                        </option>
                                        <option value="LOCKED">Tạm khóa</option>
                                        <option value="INACTIVE">
                                          Ngừng dùng
                                        </option>
                                      </select>
                                    </label>
                                    <div className="layout-bin-barcode">
                                      <code>{bin.barcode}</code>
                                      {canPrint &&
                                        activeBinIds.has(id(bin.id)) && (
                                          <button
                                            type="button"
                                            onClick={() => printBin(bin)}
                                          >
                                            Xem / in QR ô kệ
                                          </button>
                                        )}
                                    </div>
                                  </div>
                                ))}
                              {!binForms.some(
                                (bin) =>
                                  bin.floorNo === floor &&
                                  bin.binNo <= Number(rackForm.binsPerFloor),
                              ) && <p>Ô mới sẽ được tạo khi lưu kệ.</p>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {canEdit && (
                    <div className="layout-panel-actions">
                      {!adding && (
                        <button
                          type="button"
                          className="danger"
                          disabled={busy}
                          onClick={() =>
                            setConfirmation({
                              title: "Xác nhận xóa kệ",
                              message: `Bỏ kệ ${rackForm.zoneCode}-${rackForm.code} và toàn bộ ô của kệ khỏi bản nháp? Kệ chỉ bị xóa khỏi kho khi áp dụng sơ đồ. Chỉ thực hiện khi đã chuyển hết hàng và xử lý hàng chờ xếp.`,
                              label: "Xác nhận xóa kệ",
                              tone: "danger",
                              run: removeRack,
                            })
                          }
                        >
                          Xóa kệ
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={confirmDiscard}
                        disabled={busy}
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          setConfirmation({
                            title: adding
                              ? "Xác nhận thêm kệ"
                              : "Xác nhận lưu thay đổi",
                            message: adding
                              ? `Thêm kệ ${rackForm.zoneCode}-${rackForm.code || "mới"} vào bản nháp? Kệ chỉ được dùng khi áp dụng sơ đồ.`
                              : `Lưu thay đổi của kệ ${rackForm.zoneCode}-${rackForm.code} vào bản nháp? Thay đổi chỉ có hiệu lực khi áp dụng sơ đồ.`,
                            label: adding ? "Xác nhận thêm kệ" : "Xác nhận lưu",
                            run: save,
                          })
                        }
                        disabled={busy}
                      >
                        {busy ? "Đang lưu..." : "Lưu vào bản nháp"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>
      </div>
      {showLabels && (
        <div
          className="layout-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowLabels(false);
          }}
        >
          <div
            className="layout-label-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="layout-label-title"
          >
            <div className="layout-modal-heading">
              <div>
                <small>TEM VỊ TRÍ KHO</small>
                <h2 id="layout-label-title">In tem vị trí</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowLabels(false)}
                aria-label="Đóng"
              >
                ×
              </button>
            </div>
            <p>
              Chọn ô cần in. Mã vị trí và QR được lấy từ cấu hình kho đã công
              bố.
            </p>
            <label className="layout-select-all">
              <input
                type="checkbox"
                checked={
                  selectedLabels.length ===
                    (layout?.active?.bins || []).length &&
                  selectedLabels.length > 0
                }
                onChange={(event) =>
                  setSelectedLabels(
                    event.target.checked
                      ? (layout?.active?.bins || []).map((bin) => id(bin.id))
                      : [],
                  )
                }
              />{" "}
              Chọn tất cả ô
            </label>
            <div className="layout-label-list">
              {(layout?.active?.bins || []).map((bin) => (
                <label key={id(bin.id)}>
                  <input
                    type="checkbox"
                    checked={selectedLabels.includes(id(bin.id))}
                    onChange={(event) =>
                      setSelectedLabels((current) =>
                        event.target.checked
                          ? [...current, id(bin.id)]
                          : current.filter((value) => value !== id(bin.id)),
                      )
                    }
                  />
                  <span>{bin.locationCode}</span>
                </label>
              ))}
            </div>
            {!(layout?.active?.bins || []).length && (
              <p>Chưa có ô được công bố để in tem.</p>
            )}
            <div className="layout-modal-actions">
              <button type="button" onClick={() => setShowLabels(false)}>
                Đóng
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !selectedLabels.length}
                onClick={printSelectedLabels}
              >
                {busy
                  ? "Đang chuẩn bị..."
                  : `In ${selectedLabels.length} tem đã chọn`}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* UC-023, UC-024 - [QUẢN LÝ KHU KHO] Hộp thoại thêm khu / sửa khu (kèm nút xóa khu khi sửa) */}
      {zoneForm && (() => {
        const editing = zoneForm.mode === "edit";
        // Số kệ của khu trong bản nháp: khu còn kệ thì không được đổi loại kho và không được xóa
        const zoneRackCount = editing ? racksOfZone(zoneForm.code).length : 0;
        const changeZone = (change) => setZoneForm({ ...zoneForm, ...change });
        return (
          <div
            className="layout-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !busy) setZoneForm(null);
            }}
          >
            <div className="layout-label-modal layout-zone-modal" role="dialog" aria-modal="true" aria-labelledby="layout-zone-title">
              <div className="layout-modal-heading">
                <div>
                  <small>{editing ? "SỬA KHU" : "THÊM KHU"}</small>
                  <h2 id="layout-zone-title">{editing ? `Khu ${zoneForm.code}` : "Khu mới"}</h2>
                </div>
                <button type="button" onClick={() => setZoneForm(null)} disabled={busy} aria-label="Đóng">
                  ×
                </button>
              </div>
              <div className="layout-panel-fields">
                <label>
                  Mã khu
                  <input
                    value={zoneForm.code}
                    disabled={editing || busy}
                    placeholder="Ví dụ: C, LOI, NL2"
                    onChange={(event) => changeZone({ code: event.target.value.toUpperCase() })}
                  />
                  {!editing && <small>Mã khu nằm trong mã của mọi ô kệ (ví dụ C-01-T1-O01) nên không đổi được sau khi thêm.</small>}
                </label>
                <label>
                  Tên khu
                  <input
                    value={zoneForm.name}
                    disabled={busy}
                    placeholder="Ví dụ: Khu thành phẩm C"
                    onChange={(event) => changeZone({ name: event.target.value })}
                  />
                </label>
                <label>
                  Thuộc kho
                  <select
                    value={zoneForm.warehouseType}
                    disabled={busy || zoneRackCount > 0}
                    onChange={(event) => changeZone({ warehouseType: event.target.value })}
                  >
                    {WAREHOUSE_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  {zoneRackCount > 0 && <small>Khu đang có {zoneRackCount} kệ nên không đổi được loại kho.</small>}
                </label>
                {editing && (
                  <label>
                    Trạng thái
                    <select value={zoneForm.status} disabled={busy} onChange={(event) => changeZone({ status: event.target.value })}>
                      <option value="ACTIVE">Hoạt động</option>
                      <option value="INACTIVE">Ngừng dùng</option>
                    </select>
                    {zoneForm.status === "INACTIVE" && (
                      <small>Mọi ô trong khu sẽ ngừng dùng khi áp dụng sơ đồ. Chỉ ngừng dùng khi khu đã hết hàng và hết hàng chờ xếp.</small>
                    )}
                  </label>
                )}
                <label>
                  Ghi chú
                  <input
                    value={zoneForm.note}
                    disabled={busy}
                    placeholder="Mô tả ngắn mục đích lưu trữ..."
                    onChange={(event) => changeZone({ note: event.target.value })}
                  />
                </label>
              </div>
              <div className="layout-modal-actions">
                {editing && (
                  <button
                    type="button"
                    className="danger"
                    disabled={busy || zoneRackCount > 0}
                    title={zoneRackCount > 0 ? "Hãy xóa hết kệ của khu trước khi xóa khu" : ""}
                    onClick={() =>
                      setConfirmation({
                        title: "Xác nhận xóa khu",
                        message: `Xóa khu ${zoneForm.code} khỏi bản nháp? Khu chỉ bị xóa khỏi kho khi áp dụng sơ đồ.`,
                        label: "Xác nhận xóa khu",
                        tone: "danger",
                        run: () => removeZone(zoneForm.code),
                      })
                    }
                  >
                    Xóa khu
                  </button>
                )}
                <button type="button" onClick={() => setZoneForm(null)} disabled={busy}>
                  Hủy
                </button>
                <button type="button" className="primary" onClick={saveZone} disabled={busy}>
                  {busy ? "Đang lưu..." : editing ? "Lưu vào bản nháp" : "Thêm khu vào bản nháp"}
                </button>
              </div>
              {editing && zoneRackCount > 0 && (
                <p className="layout-zone-modal-note">Muốn xóa khu: hãy xóa hết {zoneRackCount} kệ của khu trước.</p>
              )}
            </div>
          </div>
        );
      })()}
      {confirmation && (
        <div className="layout-modal-backdrop">
          <div
            className="layout-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="layout-confirm-title"
          >
            <h2 id="layout-confirm-title">{confirmation.title}</h2>
            <p>{confirmation.message}</p>
            <div className="layout-modal-actions">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmation(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className={
                  confirmation.tone === "danger" ? "danger" : "primary"
                }
                disabled={confirmBusy}
                onClick={confirmAction}
              >
                {confirmBusy ? "Đang thực hiện..." : confirmation.label}
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div
          key={toast.key}
          className={`layout-toast ${toast.type === "error" ? "error" : "success"}`}
          role={toast.type === "error" ? "alert" : "status"}
        >
          {toast.text}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Đóng thông báo"
          >
            ×
          </button>
        </div>
      )}
    </main>
  );
}
