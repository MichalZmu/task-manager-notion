import { Router } from "express";
import { getUserGoals, updateHabiticaSettings, updateUserGoals } from "../controllers/user.controller.js";
import { authenticateToken } from "../middleware/auth.js";

const router = Router();

router.put("/habitica", authenticateToken, updateHabiticaSettings);
router.get("/goals", authenticateToken, getUserGoals);
router.put("/goals", authenticateToken, updateUserGoals);
router.post("/goals", authenticateToken, updateUserGoals);

export default router;