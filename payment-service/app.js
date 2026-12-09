const express = require('express');

const dotenv = require("dotenv");

dotenv.config();

const mongoose = require("mongoose");

const paymentRoutes = require("./routes/payment");
const errorHandler = require('./middleware/errorHandler');

const port = process.env.PORT || 5005;

const handleStripeWebhook = require('./controllers/stripeWebhookController');

const app = express();

app.post('/api/v1/payments/webhooks/stripe', express.raw({ type: 'application/json' }), handleStripeWebhook);

app.use(express.json());

app.use('/api/v1/payments', paymentRoutes);
app.use(errorHandler);

mongoose
.connect(process.env.MONGO_URI)
.then(() => {
  console.log('Connected to MongoDB');
}).catch((err) => {
  console.error('Error connecting to MongoDB:', err);
});


app.listen(port, () => {
  console.log(`Shopping cart Service listening on port ${port}`);
});
