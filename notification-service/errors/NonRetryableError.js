class NonRetryableError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'NonRetryableError';
    this.retryable = false;
  }
}

module.exports = NonRetryableError;
