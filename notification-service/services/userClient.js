const NonRetryableError = require('../errors/NonRetryableError');

class UserClient {
  constructor({ env = process.env, fetchImpl = fetch } = {}) {
    this.baseUrl = (env.USER_SERVICE_URL || 'http://localhost:5001').replace(/\/+$/, '');
    this.token = env.INTERNAL_SERVICE_TOKEN;
    this.timeoutMs = Number(env.USER_SERVICE_TIMEOUT_MS) || 5000;
    this.fetch = fetchImpl;
  }

  async getUserById(userId) {
    if (!this.token) {
      throw new Error('Missing INTERNAL_SERVICE_TOKEN for user-service lookup');
    }

    const response = await this.fetch(
      `${this.baseUrl}/internal/users/${encodeURIComponent(userId)}`,
      {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(this.timeoutMs)
      }
    );

    if (response.status === 400 || response.status === 404) {
      throw new NonRetryableError(`User ${userId} could not be resolved (status ${response.status})`);
    }

    if (!response.ok) {
      throw new Error(`User service returned ${response.status} for user ${userId}`);
    }

    const data = await response.json();
    if (!data?.user?.email) {
      throw new NonRetryableError(`User ${userId} does not have an email address`);
    }

    return data.user;
  }
}

module.exports = UserClient;
