import { Router } from "express";
import { updateHabiticaSettings } from "../controllers/user.controller.js";
import { authenticateToken } from "../middleware/auth.js";

const router = Router();

router.put("/habitica", authenticateToken, updateHabiticaSettings);

export default router;