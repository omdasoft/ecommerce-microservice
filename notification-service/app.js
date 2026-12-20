const express = require('express');
const dotenv = require('dotenv');
dotenv.config();

const mongoose = require('mongoose');
const ProcessedEvent = require('./models/processedEvent');
const OrderEventConsumer = require('./services/OrderEventConsumer');
const NotificationWorker = require('./services/notificationWorker');
const notificationRoutes = require('./routes/notification');
const errorHandler = require('./middleware/errorHandler');

const port = process.env.PORT || 5006;
const mongoURI = process.env.MONGO_URI;

const app = express();
const consumer = new OrderEventConsumer();
const worker = new NotificationWorker();
let httpServer;

app.use(express.json());

app.use('/api/v1/notifications', notificationRoutes);
app.use(errorHandler);

mongoose
  .connect(mongoURI)
  .then(async () => {
    await ProcessedEvent.init();
    console.log('Connected to MongoDB');

    httpServer = app.listen(port, () => {
      console.log(`Notification service listening on port ${port}`);
    });

    worker.start();
    await consumer.start();
  })
  .catch((err) => {
    console.error('Error starting notification service:', err);
    process.exit(1);
  });

async function shutdown(signal) {
  console.log(`Notification service received ${signal}; shutting down`);
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await consumer.stop();
  await worker.stop();
  await mongoose.disconnect();
  process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
