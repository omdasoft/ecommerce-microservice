const OrderService = require('../Services/OrderService');
const OrchestratorService = require('../Services/OrchestratorService');
const orderService = new OrderService();
const orchestratorService = new OrchestratorService();

const getOrders = async (req, res, next) => {
  try {
    const orders = await orderService.findAll();
    res.json(orders);
  } catch (error) {
    next(error);
  }
};

const createOrder = async (req, res, next) => {
    try {
      const orderDetails = {
        ...req.body,
        userId: req.userId
      };

      const result = await orchestratorService.placeOrder(orderDetails, req.get('Idempotency-Key'));
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      next(error);
    }
};

 const confirmPayment = async (req, res, next) => {
    const token = process.env.PAYMENT_CONFIRMATION_TOKEN;
    if (!token || req.get('authorization') !== `Bearer ${token}`) return res.sendStatus(401);
    try {
      await orderService.confirmPayment(req.params.orderId, req.body || {});
      return res.sendStatus(200);
    } catch (error) {
      return next(error);
    }
  };

  const getOrderById = async (req, res, next) => {
    try {
      const order = await orderService.findById(req.params.orderId);
      res.json(order);
    } catch (error) {
      next(error);
    }
  };

module.exports = {
  getOrders,
  createOrder,
  confirmPayment,
  getOrderById
};
