const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const AppError = require('../errors/AppError');

async function handleStripeWebhook(req, res, next) {
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.get('stripe-signature'),
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    return next(new AppError(
      'INVALID_STRIPE_WEBHOOK',
      'The Stripe webhook signature is invalid',
      400,
      { cause: error }
    ));
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
      const orderId = intent.metadata?.orderId;
      if (!orderId) return res.sendStatus(200);
      try {
        const token = process.env.PAYMENT_CONFIRMATION_TOKEN;
        if (!token) throw new Error('Missing PAYMENT_CONFIRMATION_TOKEN');
        const baseUrl = process.env.ORDER_SERVICE_URL || 'http://localhost:5003';
        const result = await fetch(`${baseUrl}/internal/orders/${encodeURIComponent(orderId)}/payment-succeeded`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentIntentId: intent.id, amountReceived: intent.amount_received, currency: intent.currency }),
          signal: AbortSignal.timeout(5000)
        });
        if (result.status === 409) {
          console.error('Order payment requires reconciliation', { orderId, paymentIntentId: intent.id });
        } else if (!result.ok) {
          throw new Error(`Order service returned ${result.status}`);
        }
      } catch (error) {
        return next(new AppError(
          'ORDER_CONFIRMATION_FAILED',
          'The order service could not confirm the payment',
          503,
          { cause: error }
        ));
      }
  }

  return res.sendStatus(200);
}

module.exports = handleStripeWebhook;
