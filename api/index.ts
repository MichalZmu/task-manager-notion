import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import authRoutes from "../routes/auth.routes.js";
import userRoutes from "../routes/user.routes.js";
import taskRoutes from "../routes/task.routes.js";
import { statsRouter } from "../routes/habitica.routes.js";
import connectDB from "../utils/db.js";
import { focusRouter } from '../routes/focus.routes.js';
import { myTasksRouter } from '../routes/my-tasks.routes.js';
import { dayPlanRouter } from '../routes/day-plan.routes.js';
import { routinesRouter } from '../routes/routines.routes.js';

dotenv.config();

const app = express();
// The standalone service is reachable only through the local Caddy proxy.
app.set('trust proxy', 'loopback');

const allowedOrigins = (process.env.FRONTEND_ORIGINS ??
    'http://localhost,http://localhost:4200,https://task-manager-notion-frontend.vercel.app')
    .split(',').map(origin => origin.trim()).filter(Boolean);

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());

app.get('/healthz', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ status: 'ok' });
});

app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("Database connection failed:", error);
    res.status(500).json({ error: "Database connection failed" });
  }
});

app.use("/api", authRoutes);
app.use("/api/user", userRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/habitica", statsRouter);
app.use('/api/focus', focusRouter);
app.use('/api/my-tasks', myTasksRouter);
app.use('/api/day-plan', dayPlanRouter);
app.use('/api/routines', routinesRouter);


export default app;
