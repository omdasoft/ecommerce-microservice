const mongoose = require('mongoose');

const processedEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  eventType: { type: String, required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: {
    type: String,
    enum: ['pending', 'processing', 'sent', 'dead'],
    default: 'pending'
  },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  lockUntil: { type: Date, default: null },
  lastError: { type: String, default: null },
  processedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

processedEventSchema.index({ status: 1, nextAttemptAt: 1, lockUntil: 1 });

module.exports = mongoose.model('ProcessedEvent', processedEventSchema);
