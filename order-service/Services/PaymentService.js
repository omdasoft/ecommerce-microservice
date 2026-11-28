const AppError = require('../errors/AppError');

class PaymentService {
  async createPayment(order){
    try {
        const paymentRespone = await fetch(`${process.env.PAYMENT_SERVICE_URL}/api/v1/payments/orders/${order._id}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                orderId: order._id,
                amount: Math.round(order.totalAmount * 100),
                paymentMethodId: 'pm_card_visa' // Assuming you have a payment method ID
            }),
            signal: AbortSignal.timeout(15000)
        });

        if (!paymentRespone.ok) {
            throw new AppError(
                'PAYMENT_SERVICE_ERROR',    
                'Failed to create payment',
                paymentRespone.status
            );
        }

        return await paymentRespone.json();
    } catch (error) {   
      if (error instanceof AppError && [400, 402, 422].includes(error.statusCode)) throw error;
      console.error('Error creating payment:', error);
      throw new AppError('PAYMENT_OUTCOME_UNKNOWN', 'Payment confirmation is pending', 503, { cause: error });
    }
  }
}

module.exports = PaymentService;
