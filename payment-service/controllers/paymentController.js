
const Payment = require('../models/payment');
const AppError = require('../errors/AppError');

const dotenv = require("dotenv");

dotenv.config();

const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);

const orderPayment = async (req, res, next) => {
    const { orderId } = req.params;

    try {
        const payments = await Payment.find({ orderId });
        return res.json(payments);
    } catch (error) {
        return next(error);
    }
}

const createPayment = async (req, res, next) => {
    const { orderId } = req.params;

    const { amount, paymentMethodId } = req.body;

    try {
        const idempotencyKey = `order:${orderId}:payment-intent`;

        const existingPayment = await Payment.findOne({ idempotencyKey: idempotencyKey });

        if (existingPayment) {
            return res.status(200).json({
                paymentId: existingPayment._id,
                status: existingPayment.status,
            });
        }

        //create a charge using stripe
        let paymentIntent;
        try {
            paymentIntent = await stripe.paymentIntents.create({
                amount: amount,
                currency: 'usd',
                payment_method: paymentMethodId,
                automatic_payment_methods: {
                    enabled: true,
                    allow_redirects: 'never'
                },
                confirm: true,
                metadata: {
                    orderId: orderId
                }
            }, {
                idempotencyKey
            });
        } catch (error) {
            if (error.type === 'StripeCardError') {
                return next(new AppError('PAYMENT_DECLINED', error.message, 402, { cause: error }));
            }
            return next(new AppError(
                'PAYMENT_PROVIDER_ERROR',
                'The payment provider could not process the request',
                502,
                { cause: error }
            ));
        }


        const needsClientAction = paymentIntent.status === 'requires_action';

        //save the payment record
        const payment = new Payment({
            orderId,
            amount,
            status: paymentIntent.status,
            paymentMethod: "stripe",
            idempotencyKey: idempotencyKey
        });

        await payment.save();

        res.status(201).json({
            paymentId: payment._id,
            status: payment.status,
            ...(needsClientAction && {
                clientSecret: paymentIntent.client_secret,
            })
        });

    } catch (error) {
        return next(error);
    }
}

const getPayment = async (req, res, next) => {
    const { id } = req.params;

    try {
        const payment = await Payment.findOne({ _id: id });

        if (!payment) {
            throw new AppError('PAYMENT_NOT_FOUND', 'The payment was not found', 404);
        }

        return res.json(payment);
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    orderPayment,
    createPayment,
    getPayment
}
