const express = require('express');
const dotenv = require("dotenv");
dotenv.config();

const notificationRoutes = require("./routes/notification");    

const port = process.env.PORT || 5006;

const app = express();

app.use(express.json());

app.use("/api/v1/notifications", notificationRoutes);

app.listen(port, () => {
  console.log(`Notification service listening on port ${port}`);
});