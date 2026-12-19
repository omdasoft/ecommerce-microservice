const amqp = require('amqplib');
const { once } = require('events');
const { randomUUID } = require('crypto');
const OutboxEvent = require('../models/outboxEvent');

const EXCHANGE = 'order.events';
const ROUTING_KEYS = {
    OrderCompleted: 'order.completed'
};

class OutboxPublisher {
    constructor({ outboxModel = OutboxEvent, client = amqp, env = process.env, logger = console } = {}) {
        this.outboxModel = outboxModel;
        this.client = client;
        this.env = env;
        this.logger = logger;
        this.workerId = `order-outbox-${process.pid}-${randomUUID()}`;
        this.pollIntervalMs = Number(env.OUTBOX_POLL_INTERVAL_MS) || 1000;
        this.leaseMs = Number(env.OUTBOX_LEASE_MS) || 30000;
        this.retryBaseMs = Number(env.OUTBOX_RETRY_BASE_MS) || 1000;
        this.retryMaxMs = Number(env.OUTBOX_RETRY_MAX_MS) || 60000;
        this.running = false;
        this.connection = null;
        this.channel = null;
        this.returnedEventIds = new Set();
        this.loopPromise = null;
    }

    rabbitUrl() {
        const user = encodeURIComponent(this.env.RABBITMQ_USER || 'ecommerce');
        const password = encodeURIComponent(this.env.RABBITMQ_PASSWORD || 'ecommerce-dev-password');
        const host = this.env.RABBITMQ_HOST || 'localhost';
        const port = this.env.RABBITMQ_PORT || 5672;
        return `amqp://${user}:${password}@${host}:${port}`;
    }

    async getChannel() {
        if (this.channel) return this.channel;

        let connection = this.connection;
        if (!connection) {
            connection = await this.client.connect(this.rabbitUrl(), {
                timeout: Number(this.env.RABBITMQ_CONNECTION_TIMEOUT_MS) || 5000,
                heartbeat: 30
            });
            this.connection = connection;
            connection.on('error', (error) => {
                this.logger.error('RabbitMQ connection error:', error.message);
            });
            connection.on('close', () => {
                this.connection = null;
                this.channel = null;
            });
        }

        const channel = await connection.createConfirmChannel();
        channel.on('error', (error) => {
            this.logger.error('RabbitMQ publisher channel error:', error.message);
        });
        channel.on('close', () => {
            this.channel = null;
        });
        channel.on('return', (message) => {
            if (message.properties.messageId) this.returnedEventIds.add(message.properties.messageId);
        });
        await channel.assertExchange(EXCHANGE, 'topic', { durable: true });

        this.connection = connection;
        this.channel = channel;
        return channel;
    }

    async claimNextEvent() {
        const now = new Date();
        return this.outboxModel.findOneAndUpdate({
            status: 'pending',
            $and: [
                { $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }] },
                { $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] }
            ]
        }, {
            $set: {
                lockedBy: this.workerId,
                lockUntil: new Date(now.getTime() + this.leaseMs)
            },
            $inc: { attempts: 1 }
        }, {
            new: true,
            sort: { createdAt: 1 }
        });
    }

    async publish(event) {
        const routingKey = ROUTING_KEYS[event.eventType];
        if (!routingKey) throw new Error(`No RabbitMQ routing key configured for ${event.eventType}`);

        const channel = await this.getChannel();
        const occurredAt = event.occurredAt || event.createdAt;
        const envelope = {
            eventId: event.eventId,
            eventType: event.eventType,
            schemaVersion: event.schemaVersion || 1,
            aggregateId: event.aggregateId,
            occurredAt,
            payload: event.payload
        };
        const writable = channel.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(envelope)), {
            persistent: true,
            mandatory: true,
            contentType: 'application/json',
            messageId: event.eventId,
            type: event.eventType,
            timestamp: new Date(occurredAt).getTime(),
            headers: { schemaVersion: envelope.schemaVersion }
        });

        try {
            if (!writable) await once(channel, 'drain');
            await channel.waitForConfirms();
            if (this.returnedEventIds.delete(event.eventId)) {
                throw new Error(`RabbitMQ did not route event ${event.eventId} to a queue`);
            }
        } catch (error) {
            this.returnedEventIds.delete(event.eventId);
            throw error;
        }
    }

    async markPublished(event) {
        const result = await this.outboxModel.updateOne({
            _id: event._id,
            status: 'pending',
            lockedBy: this.workerId
        }, {
            $set: { status: 'published', publishedAt: new Date() },
            $unset: { lockedBy: 1, lockUntil: 1, nextAttemptAt: 1 }
        });

        if (!result.modifiedCount) {
            this.logger.warn(`Outbox event ${event.eventId} was confirmed but its claim was no longer owned; it may be delivered again.`);
        }
    }

    async releaseForRetry(event, error) {
        const exponent = Math.min(Math.max(event.attempts - 1, 0), 16);
        const backoff = Math.min(this.retryBaseMs * (2 ** exponent), this.retryMaxMs);
        const delay = Math.min(Math.round(backoff * (0.5 + Math.random())), this.retryMaxMs);
        await this.outboxModel.updateOne({
            _id: event._id,
            status: 'pending',
            lockedBy: this.workerId
        }, {
            $set: { nextAttemptAt: new Date(Date.now() + delay) },
            $unset: { lockedBy: 1, lockUntil: 1 }
        });
        this.logger.error(`Could not publish outbox event ${event.eventId}; retrying in ${delay}ms:`, error.message);
    }

    async run() {
        while (this.running) {
            try {
                const event = await this.claimNextEvent();
                if (!event) {
                    await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
                    continue;
                }

                try {
                    await this.publish(event);
                    await this.markPublished(event);
                    this.logger.info(`Published outbox event ${event.eventId}`);
                } catch (error) {
                    try {
                        await this.releaseForRetry(event, error);
                    } catch (releaseError) {
                        this.logger.error(`Could not release outbox event ${event.eventId}; its lease will expire:`, releaseError.message);
                    }
                }
            } catch (error) {
                this.logger.error('Outbox publisher loop failed:', error.message);
                await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
            }
        }
    }

    start() {
        if (this.running) return this.loopPromise;
        this.running = true;
        this.loopPromise = this.run();
        return this.loopPromise;
    }

    async stop() {
        this.running = false;
        if (this.channel) await this.channel.close().catch(() => {});
        if (this.loopPromise) await this.loopPromise;
        if (this.connection) await this.connection.close().catch(() => {});
        this.channel = null;
        this.connection = null;
    }
}

module.exports = OutboxPublisher;
