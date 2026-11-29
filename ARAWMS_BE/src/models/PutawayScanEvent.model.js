/*
 * File: PutawayScanEvent.model.js
 * Author: Duy Anh
 * Date: 2026-10-28
 * Description: Records each accepted finished-goods putaway scan with a stable request ID. Unique request and unit IDs prevent retries or concurrent devices from placing a unit twice.
 */
import mongoose from 'mongoose';

const { Schema } = mongoose;

const schema = new Schema({
  requestId: { type: String, required: true, unique: true },
  allocationId: { type: Schema.Types.ObjectId, ref: 'PutawayAllocation', required: true, index: true },
  lineId: { type: Schema.Types.ObjectId, required: true },
  // UC-064, UC-101 - Một chiếc có thể được xếp kệ nhiều lần qua các phiếu nhập khác nhau (nhập lần đầu, nhập lại hàng hoàn)
  productUnitId: { type: Schema.Types.ObjectId, ref: 'ProductUnit', required: true, index: true },
  barcode: { type: String, required: true },
  sourceLocationId: { type: Schema.Types.ObjectId, ref: 'WarehouseLocation', required: true },
  targetLocationId: { type: Schema.Types.ObjectId, ref: 'WarehouseLocation', required: true, index: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, collection: 'putaway_scan_events' });

schema.index({ allocationId: 1, lineId: 1, createdAt: -1 });
// UC-064 - Trong cùng một phân bổ xếp kệ, mỗi chiếc chỉ được xác nhận một lần (chặn quét trùng / hai thiết bị cùng xếp)
schema.index({ allocationId: 1, productUnitId: 1 }, { unique: true });

export default mongoose.model('PutawayScanEvent', schema);
