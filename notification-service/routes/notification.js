const express = require('express');
const router = express.Router();
const notifcationController = require('../controllers/notificationController');

router.post('/', notifcationController.sendNotification);

module.exports = router;