const NonRetryableError = require('../errors/NonRetryableError');
const ProcessedEvent = require('../models/processedEvent');
const UserClient = require('./userClient');
const sendEmail = require('./emailService');

function formatCurrency(amount, currency) {
  const code = String(currency || 'usd').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(amount);
  } catch {
    return `${amount} ${code}`;
  }
}

class OrderCompletedHandler {
  constructor({ processedEventModel = ProcessedEvent, userClient = new UserClient(), emailSender = sendEmail, env = process.env } = {}) {
    this.processedEventModel = processedEventModel;
    this.userClient = userClient;
    this.emailSender = emailSender;
    this.env = env;
  }

  validateEvent(event) {
    if (!event || typeof event !== 'object') throw new NonRetryableError('Event payload must be a JSON object');
    if (event.eventType !== 'OrderCompleted') throw new NonRetryableError(`Unsupported event type: ${event.eventType}`);
    if (event.schemaVersion !== 1) throw new NonRetryableError(`Unsupported schemaVersion: ${event.schemaVersion}`);
    const { payload } = event;
    if (
      typeof event.eventId !== 'string' || !event.eventId.trim() || !payload ||
      typeof payload.orderId !== 'string' || !payload.orderId.trim() ||
      typeof payload.userId !== 'string' || !payload.userId.trim() ||
      typeof payload.totalAmount !== 'number' || !Number.isFinite(payload.totalAmount) ||
      typeof payload.currency !== 'string' || !payload.currency.trim()
    ) throw new NonRetryableError('Invalid OrderCompleted event envelope or payload');
  }

  async enqueue(event) {
    this.validateEvent(event);
    try {
      await this.processedEventModel.create({
        eventId: event.eventId,
        eventType: event.eventType,
        payload: event.payload,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date()
      });
      return { status: 'queued' };
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await this.processedEventModel.findOne({ eventId: event.eventId }).lean();
      if (!existing) throw error;
      return { status: 'duplicate', jobStatus: existing.status };
    }
  }

  async claimNext({ now = new Date(), leaseMs = 60000 } = {}) {
    return this.processedEventModel.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: now } },
          { status: 'processing', lockUntil: { $lte: now } }
        ]
      },
      {
        $set: { status: 'processing', lockUntil: new Date(now.getTime() + leaseMs) },
        $inc: { attempts: 1 }
      },
      { sort: { nextAttemptAt: 1, createdAt: 1 }, returnDocument: 'after' }
    ).lean();
  }

  async deliver(job) {
    try {
      if (job.eventType === 'ManualNotification') {
        await this.emailSender(job.payload.to, job.payload.subject, job.payload.text);
        await this.processedEventModel.updateOne(
          { _id: job._id, status: 'processing' },
          { $set: { status: 'sent', processedAt: new Date() }, $unset: { lockUntil: 1, lastError: 1 } }
        );
        return { status: 'sent' };
      }
      if (job.eventType !== 'OrderCompleted') {
        throw new NonRetryableError(`Unsupported notification job type: ${job.eventType}`);
      }
      const user = await this.userClient.getUserById(job.payload.userId);
      const formattedTotal = formatCurrency(job.payload.totalAmount, job.payload.currency);
      const greeting = user.name ? `Hi ${user.name},` : 'Hello,';
      const text = [
        greeting, '',
        `Your order #${job.payload.orderId} has been confirmed and payment of ${formattedTotal} was received.`,
        '', 'Thank you for shopping with us.'
      ].join('\n');
      await this.emailSender(user.email, `Order confirmed: #${job.payload.orderId}`, text);
      await this.processedEventModel.updateOne(
        { _id: job._id, status: 'processing' },
        { $set: { status: 'sent', processedAt: new Date() }, $unset: { lockUntil: 1, lastError: 1 } }
      );
      return { status: 'sent' };
    } catch (error) {
      const maxAttempts = Number(this.env.NOTIFICATION_MAX_RETRIES) || 5;
      const retryBaseMs = Number(this.env.NOTIFICATION_RETRY_BASE_MS) || 1000;
      const retryMaxMs = Number(this.env.NOTIFICATION_RETRY_MAX_MS) || 30000;
      const exhausted = error.retryable === false || job.attempts >= maxAttempts;
      const delayMs = Math.min(retryBaseMs * (2 ** Math.max(job.attempts - 1, 0)), retryMaxMs);
      await this.processedEventModel.updateOne(
        { _id: job._id, status: 'processing' },
        {
          $set: {
            status: exhausted ? 'dead' : 'pending',
            nextAttemptAt: new Date(Date.now() + delayMs),
            lastError: String(error.message || error).slice(0, 1000)
          },
          $unset: { lockUntil: 1 }
        }
      );
      return { status: exhausted ? 'dead' : 'pending', delayMs, error };
    }
  }
}

module.exports = OrderCompletedHandler;
