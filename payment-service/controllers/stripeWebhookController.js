const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

function handleStripeWebhook(req, res) {
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.get('stripe-signature'),
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error('Stripe webhook verification failed:', error.message);
    return res.sendStatus(400);
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
    console.log('Payment succeeded', {
      eventId: event.id,
      paymentIntentId: intent.id,
      orderId: intent.metadata?.orderId,
    });
  }

  return res.sendStatus(200);
}

module.exports = handleStripeWebhook;
