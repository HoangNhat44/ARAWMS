/*
 * File: CounterSequence.model.js
 * Author: Duy Anh
 * Date: 2026-10-21
 * Description: Generates unique business codes with atomic counters.
 */
import mongoose from 'mongoose';
import baseSchemaPlugin from './plugins/baseSchema.plugin.js';

const { Schema } = mongoose;

const counterSequenceSchema = new Schema(
  {
    sequenceKey: { type: String, required: true, unique: true, index: true },
    seq: { type: Number, default: 0 },
  },
  { collection: 'counter_sequences' }
);

counterSequenceSchema.plugin(baseSchemaPlugin);

/**
 * Static Helper: Atomic Code Generation
 */
counterSequenceSchema.statics.getNextSequence = async function (sequenceKey, prefix, padLength = 5, options = {}) {
  const update = options.minimum === undefined
    ? { $inc: { seq: 1 } }
    : [{ $set: { seq: { $add: [{ $max: ['$seq', options.minimum] }, 1] } } }];
  const counter = await this.findOneAndUpdate(
    { sequenceKey },
    update,
    { new: true, upsert: true, setDefaultsOnInsert: true, ...(options.session ? { session: options.session } : {}) }
  );
  const paddedSeq = String(counter.seq).padStart(padLength, '0');
  return prefix ? `${prefix}-${paddedSeq}` : paddedSeq;
};

const CounterSequence = mongoose.model('CounterSequence', counterSequenceSchema);
export default CounterSequence;
