const mongoose = require('mongoose');

const outboxEventSchema = new mongoose.Schema({
    eventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: {
        type: String,
        enum: ['pending', 'published'],
        default: 'pending'
    },
    createdAt: { type: Date, default: Date.now },
    publishedAt: { type: Date, default: null }
}, { versionKey: false });

outboxEventSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('OutboxEvent', outboxEventSchema);
