const amqp = require('amqplib');
const OrderCompletedHandler = require('./orderCompletedHandler');

const ORDER_EVENTS_EXCHANGE = 'order.events';
const ORDER_COMPLETED_ROUTING_KEY = 'order.completed';
const MAIN_QUEUE = 'notification.order-events';
const DLX_EXCHANGE = 'notification.events.dlx';
const DLQ_QUEUE = 'notification.order-events.dlq';
const DLQ_ROUTING_KEY = 'order.events.dead';

class OrderEventConsumer {
  constructor({ handler = new OrderCompletedHandler(), client = amqp, env = process.env, logger = console } = {}) {
    this.handler = handler;
    this.client = client;
    this.env = env;
    this.logger = logger;
    this.prefetch = Number(env.RABBITMQ_PREFETCH) || 10;
    this.reconnectDelayMs = Number(env.RABBITMQ_RECONNECT_DELAY_MS) || 3000;
    this.running = false;
    this.connection = null;
    this.channel = null;
    this.consumerTag = null;
    this.reconnectTimer = null;
    this.inFlight = new Set();
  }

  rabbitUrl() {
    const user = encodeURIComponent(this.env.RABBITMQ_USER || 'ecommerce');
    const password = encodeURIComponent(this.env.RABBITMQ_PASSWORD || 'ecommerce-dev-password');
    return `amqp://${user}:${password}@${this.env.RABBITMQ_HOST || 'localhost'}:${this.env.RABBITMQ_PORT || 5672}`;
  }

  async setupTopology(channel) {
    await channel.assertExchange(ORDER_EVENTS_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(DLX_EXCHANGE, 'direct', { durable: true });
    await channel.assertQueue(DLQ_QUEUE, { durable: true });
    await channel.bindQueue(DLQ_QUEUE, DLX_EXCHANGE, DLQ_ROUTING_KEY);
    await channel.assertQueue(MAIN_QUEUE, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': DLX_EXCHANGE, 'x-dead-letter-routing-key': DLQ_ROUTING_KEY }
    });
    await channel.bindQueue(MAIN_QUEUE, ORDER_EVENTS_EXCHANGE, ORDER_COMPLETED_ROUTING_KEY);
  }

  scheduleReconnect() {
    if (!this.running || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectAndConsume().catch((error) => {
        this.logger.error('RabbitMQ consumer reconnect failed:', error.message);
        this.scheduleReconnect();
      });
    }, this.reconnectDelayMs);
  }

  async processMessage(channel, message) {
    if (!message) return;
    let event;
    try {
      event = JSON.parse(message.content.toString('utf8'));
    } catch (error) {
      this.logger.error('Dead-lettering notification event with invalid JSON:', error.message);
      channel.nack(message, false, false);
      return;
    }
    try {
      await this.handler.enqueue(event);
      channel.ack(message);
    } catch (error) {
      this.logger.error('Could not persist notification event; requeueing:', error.message);
      channel.nack(message, false, true);
    }
  }

  async connectAndConsume() {
    if (!this.running) return;
    const connection = await this.client.connect(this.rabbitUrl(), {
      timeout: Number(this.env.RABBITMQ_CONNECTION_TIMEOUT_MS) || 5000,
      heartbeat: 30
    });
    this.connection = connection;
    connection.on('error', (error) => this.logger.error('RabbitMQ connection error:', error.message));
    connection.on('close', () => {
      this.connection = null;
      this.channel = null;
      this.consumerTag = null;
      this.scheduleReconnect();
    });

    const channel = await connection.createChannel();
    this.channel = channel;
    channel.on('error', (error) => this.logger.error('RabbitMQ channel error:', error.message));
    channel.on('close', () => { this.channel = null; this.consumerTag = null; });
    await this.setupTopology(channel);
    await channel.prefetch(this.prefetch);
    const { consumerTag } = await channel.consume(MAIN_QUEUE, (message) => {
      const work = this.processMessage(channel, message).finally(() => this.inFlight.delete(work));
      this.inFlight.add(work);
    }, { noAck: false });
    this.consumerTag = consumerTag;
    this.logger.info(`Persisting OrderCompleted events from ${MAIN_QUEUE}`);
  }

  async start() {
    if (this.running) return;
    this.running = true;
    try {
      await this.connectAndConsume();
    } catch (error) {
      this.logger.error('Initial RabbitMQ consumer connection failed:', error.message);
      this.scheduleReconnect();
    }
  }

  async stop() {
    this.running = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.channel && this.consumerTag) await this.channel.cancel(this.consumerTag).catch(() => {});
    if (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
    if (this.channel) await this.channel.close().catch(() => {});
    if (this.connection) await this.connection.close().catch(() => {});
    this.channel = null;
    this.connection = null;
    this.consumerTag = null;
  }
}

module.exports = OrderEventConsumer;
