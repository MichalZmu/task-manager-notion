import {Router} from "express";
import {getTasks, getTaskStats} from "../controllers/task.controller.js";
import {authenticateToken} from "../middleware/auth.js";

const router = Router();

router.use(authenticateToken);

router.get("/", getTasks);      // odpowiada /api/tasks
router.get("/stats", getTaskStats); // odpowiada /api/tasks/stats

export default router;