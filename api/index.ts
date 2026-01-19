// src/index.ts
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

// Importy routerów
import authRoutes from "../routes/auth.routes.js";
import userRoutes from "../routes/user.routes.js";
import taskRoutes from "../routes/task.routes.js";
import { statsRouter } from "../routes/habitica.routes.js"; // To zostawiamy jak było

dotenv.config();

const app = express();


const corsOptions: cors.CorsOptions = {
  origin: ["http://localhost:3000", "http://localhost:4200"],
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true // Pamiętaj o tym jeśli używasz cookies
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());

// Rejestracja tras
app.use("/api", authRoutes);            // /api/login, /api/register (uwaga: w auth.routes nie dałem prefixu, wiec tutaj /api pasuje idealnie, ale w kontrolerze ścieżki to /login)
// POPRAWKA: w auth.routes.ts zdefiniowałem /login, więc app.use("/api", ...) da /api/login. OK.

app.use("/api/user", userRoutes);       // /api/user/habitica
app.use("/api/tasks", taskRoutes);      // /api/tasks oraz /api/tasks/stats
app.use("/api/habitica", statsRouter);  // /api/habitica/...

export default app;