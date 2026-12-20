const OrderCompletedHandler = require('./orderCompletedHandler');

class NotificationWorker {
  constructor({ handler = new OrderCompletedHandler(), env = process.env, logger = console } = {}) {
    this.handler = handler;
    this.env = env;
    this.logger = logger;
    this.pollIntervalMs = Number(env.NOTIFICATION_WORKER_POLL_MS) || 1000;
    this.leaseMs = Number(env.NOTIFICATION_EVENT_LEASE_MS) || 60000;
    this.concurrency = Math.max(1, Number(env.NOTIFICATION_WORKER_CONCURRENCY) || 1);
    this.running = false;
    this.timer = null;
    this.inFlight = new Set();
  }

  async poll() {
    if (!this.running || this.inFlight.size >= this.concurrency) return;
    const job = await this.handler.claimNext({ leaseMs: this.leaseMs });
    if (!job) return;
    const work = this.handler.deliver(job).then((result) => {
      if (result.status === 'dead') {
        this.logger.error(`Notification ${job.eventId} moved to dead status after ${job.attempts} attempts:`, result.error.message);
      } else if (result.status === 'pending') {
        this.logger.warn(`Notification ${job.eventId} will retry in ${result.delayMs}ms:`, result.error.message);
      } else {
        this.logger.info(`Sent order confirmation for event ${job.eventId}`);
      }
    }).catch((error) => {
      this.logger.error(`Could not process notification job ${job.eventId}:`, error.message);
    }).finally(() => { this.inFlight.delete(work); });
    this.inFlight.add(work);
    await work;
  }

  schedule() {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      try {
        await this.poll();
      } catch (error) {
        this.logger.error('Notification worker poll failed:', error.message);
      }
      this.schedule();
    }, this.pollIntervalMs);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.schedule();
    this.logger.info(`Notification job worker started (poll ${this.pollIntervalMs}ms)`);
  }

  async stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
    this.timer = null;
  }
}

module.exports = NotificationWorker;
