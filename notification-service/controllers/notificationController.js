
const AppError = require('../errors/AppError');
const ProcessedEvent = require('../models/processedEvent');

const sendNotification = async (req, res, next) => {
  const { to, subject, text } = req.body;

  try {
    if (!to || !subject || !text) {
      return next(new AppError('INVALID_NOTIFICATION', 'Notification requires to, subject, and text fields', 400));
    }
    const eventId = `manual:${require('crypto').randomUUID()}`;
    await ProcessedEvent.create({
      eventId,
      eventType: 'ManualNotification',
      payload: { to, subject, text },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date()
    });
    res.status(202).json({ message: 'Notification queued', eventId });
  } catch (error) {
    next(new AppError(
      'NOTIFICATION_SEND_FAILED',
      'The notification could not be sent',
      500,
      { cause: error }
    ));
  }
};

module.exports = { sendNotification };
