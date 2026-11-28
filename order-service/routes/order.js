const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/authenticate');
const orderController = require('../controllers/orderController');

router.get('/', orderController.getOrders);
router.get('/:orderId', orderController.getOrderById);
router.post('/', authenticate, orderController.createOrder);
router.post('/:orderId/confirm-payment', orderController.confirmPayment);

module.exports = router;