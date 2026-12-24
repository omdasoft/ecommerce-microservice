const AppError = require('../errors/AppError');
const Order = require('../models/order');
const OutboxEvent = require('../models/outboxEvent');
const ProductService = require('./ProductService');
const mongoose = require('mongoose');

class OrderService {
    constructor({ orderModel = Order, outboxModel = OutboxEvent, productService = new ProductService(), mongo = mongoose } = {}) {
        this.orderModel = orderModel;
        this.outboxModel = outboxModel;
        this.productService = productService;
        this.mongo = mongo;
    }

    prepareOrder(orderDetails) {
        if (
            !orderDetails ||
            !Array.isArray(orderDetails.items) ||
            orderDetails.items.length === 0
        ) {
            throw new AppError(
                'INVALID_ORDER',
                'An order must contain at least one item',
                400
            );
        }

        const hasInvalidItem = orderDetails.items.some((item) =>
            !item ||
            typeof item.productId !== 'string' ||
            item.productId.trim().length === 0 ||
            !Number.isSafeInteger(item.quantity) ||
            item.quantity <= 0
        );

        if (hasInvalidItem) {
            throw new AppError(
                'INVALID_ORDER_ITEM',
                'Each order item must have a product ID and a positive integer quantity',
                400
            );
        }

        const quantitiesByProduct = new Map();
        for (const item of orderDetails.items) {
            const productId = item.productId.trim();
            const quantity = (quantitiesByProduct.get(productId) || 0) + item.quantity;

            if (!Number.isSafeInteger(quantity)) {
                throw new AppError(
                    'INVALID_ORDER_ITEM',
                    'The combined quantity for a product is too large',
                    400
                );
            }

            quantitiesByProduct.set(productId, quantity);
        }

        const items = Array.from(quantitiesByProduct, ([productId, quantity]) => ({
            productId,
            quantity
        }));

        return { userId: orderDetails.userId, items };
    }

    calculateTotalAmount(items, products) {
        const totalAmount = products.reduce(
            (total, product, index) => total + product.price * items[index].quantity,
            0
        );

        if (!Number.isFinite(totalAmount)) {
            throw new AppError(
                'INVALID_ORDER_TOTAL',
                'The order total is outside the supported range',
                400
            );
        }

        return totalAmount;
    }

    findByCheckoutKey(userId, idempotencyKey) {
        return this.orderModel.findOne({ userId, idempotencyKey });
    }

    async createPendingOrder({ userId, items, totalAmount, idempotencyKey }) {
        return new this.orderModel({
            userId,
            idempotencyKey,
            items,
            totalAmount,
            status: 'pending'
        }).save();
    }

    async markAwaitingPayment(order) {
        order.status = 'awaiting_payment';
        order.compensationPendingProductIds = [];
        await order.save();
        return order;
    }

    async findById(orderId) {
        return this.orderModel.findById(orderId);
    }

    async confirmPayment(orderId, { paymentIntentId, amountReceived, currency }) {
        this.paymentConfirmationValidation(orderId, paymentIntentId, amountReceived, currency);
        const session = await this.mongo.startSession();
        let confirmationAccepted = false;
        let confirmedItems = [];
        try {
            await session.withTransaction(async () => {
                const order = await this.orderModel.findById(orderId).session(session);
                if (!order) throw new AppError('ORDER_NOT_FOUND', 'The order was not found', 404);

                if (currency === 'usd' && amountReceived === Math.round(order.totalAmount * 100)) {
                    confirmedItems = order.items.map((item) => ({
                        productId: item.productId,
                        quantity: item.quantity
                    }));
                    const completed = await this.orderModel.updateOne(
                        { _id: orderId, totalAmount: order.totalAmount, status: 'awaiting_payment' },
                        { $set: { status: 'completed', stripePaymentIntentId: paymentIntentId } },
                        { session }
                    );
                    if (completed.modifiedCount) {
                        await this.outboxModel.create([{
                            eventId: `${orderId}:OrderCompleted`,
                            eventType: 'OrderCompleted',
                            schemaVersion: 1,
                            aggregateId: orderId,
                            occurredAt: new Date(),
                            payload: {
                                orderId,
                                userId: order.userId,
                                totalAmount: order.totalAmount,
                                currency
                            }
                        }], { session });
                        confirmationAccepted = true;
                        return;
                    }

                    const alreadyCompleted = await this.orderModel.exists({
                        _id: orderId,
                        status: 'completed',
                        stripePaymentIntentId: paymentIntentId
                    }).session(session);
                    if (alreadyCompleted) {
                        confirmationAccepted = true;
                        return;
                    }
                }
            });
        } finally {
            await session.endSession();
        }

        if (confirmationAccepted) {
            const results = await Promise.allSettled(
                confirmedItems.map((item) =>
                    this.productService.commitStock(item.productId, orderId)
                )
            );
            const failures = results
                .filter((result) => result.status === 'rejected')
                .map((result) => result.reason);
            if (failures.length > 0) {
                throw new AppError(
                    'STOCK_RESERVATION_COMMIT_FAILED',
                    'Payment was accepted, but stock reservation completion needs retry',
                    503,
                    { cause: new AggregateError(failures, 'Stock reservation commit failed') }
                );
            }
            return;
        }
        await this.orderModel.updateOne({ _id: orderId }, { $addToSet: { paymentConflicts: paymentIntentId } });
        throw new AppError('PAYMENT_CONFIRMATION_CONFLICT', 'Payment requires reconciliation', 409);
    }

    paymentConfirmationValidation(orderId, paymentIntentId, amountReceived, currency) {
        if (!/^[0-9a-f]{24}$/i.test(orderId) || typeof paymentIntentId !== 'string' ||
            !/^pi_[a-zA-Z0-9_]+$/.test(paymentIntentId) || !Number.isSafeInteger(amountReceived) ||
            amountReceived <= 0 || typeof currency !== 'string') {
            throw new AppError('INVALID_CONFIRMATION', 'Invalid payment confirmation', 400);
        }
    }

    async findAll() {
        return this.orderModel.find();
    }

    async beginCompensation(order, productIds) {
        order.status = 'compensation_required';
        order.compensationPendingProductIds = [...new Set(productIds)];

        try {
            await order.save();
        } catch (error) {
            console.error(
                `Could not persist compensation state for order ${order._id}:`,
                error
            );
        }
    }

    async finishCompensation(order, pendingProductIds) {
        order.compensationPendingProductIds = pendingProductIds;
        order.status = pendingProductIds.length > 0 ? 'compensation_required' : 'cancelled';

        try {
            await order.save();
        } catch (error) {
            console.error(
                `Could not persist compensation results for order ${order._id}:`,
                error
            );
            throw new AppError(
                'ORDER_COMPENSATION_STATE_SAVE_FAILED',
                'The order failed and its compensation status could not be saved',
                500,
                { cause: error }
            );
        }
    }
}

module.exports = OrderService;
