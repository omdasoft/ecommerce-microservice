
const emailService = require('../services/emailService');

const AppError = require('../errors/AppError');

const sendNotification = async (req, res, next) => {
  const { to, subject, text } = req.body;

  try {
    await emailService(to, subject, text);
    res.status(200).json({ message: 'Notification sent successfully' });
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
