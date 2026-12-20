const nodemailer = require('nodemailer');

let cachedTransporter = null;

function getTransporter() {
  if (cachedTransporter) return cachedTransporter;

  const port = Number(process.env.EMAIL_PORT) || 2525;
  const config = {
    host: process.env.EMAIL_HOST,
    port,
    secure: port === 465,
    connectionTimeout: Number(process.env.EMAIL_CONNECTION_TIMEOUT_MS) || 10000,
    greetingTimeout: Number(process.env.EMAIL_GREETING_TIMEOUT_MS) || 10000,
    socketTimeout: Number(process.env.EMAIL_SOCKET_TIMEOUT_MS) || 20000
  };

  if (process.env.EMAIL_USER) {
    config.auth = {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASSWORD
    };
  }

  cachedTransporter = nodemailer.createTransport(config);
  return cachedTransporter;
}

const sendEmail = async (to, subject, text) => {
  if (!to || !subject || !text) {
    throw new Error('Email requires "to", "subject", and "text" fields');
  }

  const mailOptions = {
    from: process.env.EMAIL_FROM,
    to,
    subject,
    text
  };

  try {
    await getTransporter().sendMail(mailOptions);
  } catch (error) {
    console.error('Error sending email:', error.message);
    throw error;
  }
};

module.exports = sendEmail;
