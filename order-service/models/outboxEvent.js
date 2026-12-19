const mongoose = require('mongoose');

const outboxEventSchema = new mongoose.Schema({
    eventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    schemaVersion: { type: Number, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    occurredAt: { type: Date, required: true },
    status: {
        type: String,
        enum: ['pending', 'published'],
        default: 'pending'
    },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lockedBy: { type: String, default: null },
    lockUntil: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    publishedAt: { type: Date, default: null }
}, { versionKey: false });

outboxEventSchema.index({ status: 1, nextAttemptAt: 1, lockUntil: 1, createdAt: 1 });

module.exports = mongoose.model('OutboxEvent', outboxEventSchema);
