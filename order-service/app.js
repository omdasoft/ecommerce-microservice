const express = require('express');
const dotenv = require("dotenv");
dotenv.config();

const mongoose = require("mongoose");
const Order = require('./models/order');
const OutboxEvent = require('./models/outboxEvent');
const OutboxPublisher = require('./Services/OutboxPublisher');
const orderRoutes = require('./routes/order');
const errorHandler = require('./middleware/errorHandler');
const outboxPublisher = new OutboxPublisher();

const port = process.env.PORT || 5003;

const app = express();
let httpServer;

app.use(express.json());
app.post('/internal/orders/:orderId/payment-succeeded', require('./controllers/orderController').confirmPayment);

app.use('/api/v1/orders', orderRoutes);
app.use(errorHandler);

const mongoURI = process.env.MONGO_URI;

mongoose
.connect(mongoURI)
.then(async () => {
    await Order.init();
    await OutboxEvent.init();
    console.log('Connected to MongoDB');
    httpServer = app.listen(port, () => {
        console.log(`Order service running on port ${port}`);
    });
    outboxPublisher.start();
})
.catch((err) => {
    console.error('Error connecting to MongoDB:', err);
    process.exit(1);
});

async function shutdown(signal) {
    console.log(`Order service received ${signal}; shutting down`);
    if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }
    await outboxPublisher.stop();
    await mongoose.disconnect();
    process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
