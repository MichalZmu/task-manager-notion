import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import authRoutes from "../routes/auth.routes.js";
import userRoutes from "../routes/user.routes.js";
import taskRoutes from "../routes/task.routes.js";
import { statsRouter } from "../routes/habitica.routes.js";

dotenv.config();

const app = express();

const ALLOWED_ORIGIN =
    process.env.NODE_ENV === 'production'
        ? ["http://localhost:3000", "http://localhost:4200"]
        : '*';

const corsOptions: cors.CorsOptions = {
  origin: '*',
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());

app.use("/api", authRoutes);

app.use("/api/user", userRoutes);       // /api/user/habitica
app.use("/api/tasks", taskRoutes);      // /api/tasks oraz /api/tasks/stats
app.use("/api/habitica", statsRouter);  // /api/habitica/...

export default app;