import { createGoogleRouter } from './google.routes.js';
import { createPasswordRouter } from './password.routes.js';
// src/routes/auth.routes.ts
import { Router } from "express";
import {login, register} from "../controllers/auth.controllers.js";

const router = Router();
router.use(createPasswordRouter());
router.use(createGoogleRouter());

router.post("/login", login);
router.post("/register", register);

export default router;