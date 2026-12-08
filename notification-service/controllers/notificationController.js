
const emailService = require('../services/emailService');

const sendNotification = async (req, res) => {
  const { to, subject, text } = req.body;

  try {
    await emailService(to, subject, text);
    res.send('Notification sent successfully');
  } catch (error) {
    console.error('Error sending notification: ', error);
    res.status(500).send('Error sending notification');
  }
};

module.exports = { sendNotification };