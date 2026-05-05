// src/controllers/user.controller.ts
import {Request, Response} from "express";
import {User} from "../models/User.js";

interface GoalsBody {
    dailyTarget: number;
    todoTarget: number;
    focusMinutesTarget: number;
    consistencyDaysTarget: number;
}

const isValidGoalValue = (value: unknown): value is number => {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
};

const parseGoalsBody = (body: Partial<GoalsBody>) => {
    const goals = {
        dailyTarget: body.dailyTarget,
        todoTarget: body.todoTarget,
        focusMinutesTarget: body.focusMinutesTarget,
        consistencyDaysTarget: body.consistencyDaysTarget,
    };

    const invalidFields = (Object.entries(goals) as Array<[keyof GoalsBody, unknown]>)
        .filter(([, value]) => !isValidGoalValue(value))
        .map(([field]) => field);

    if (invalidFields.length > 0) {
        return {
            error: `Invalid goal fields: ${invalidFields.join(", ")}. Values must be non-negative integers.`,
        };
    }

    return { goals: goals as GoalsBody };
};

export const updateHabiticaSettings = async (req: Request, res: Response) => {
    const userEmail = (req as any).user.email;

    const { habiticaUserId, habiticaApiKey } = req.body as {
        habiticaUserId?: string;
        habiticaApiKey?: string;
    };

    if (!habiticaUserId && !habiticaApiKey) {
        return res.status(400).json({ error: "No settings provided to update" });
    }

    try {
        const updatedUser = await User.findOneAndUpdate(
            { email: userEmail },
            {
                $set: {
                    habiticaUserId: habiticaUserId,
                    habiticaApiKey: habiticaApiKey
                }
            },
            { new: true, runValidators: true }
        );

        if (!updatedUser) {
            return res.status(404).json({ error: "User not found" });
        }

        return res.status(200).json({
            message: "Habitica settings updated successfully",
        });

    } catch (error) {
        console.error("Settings update error:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
};

export const getUserGoals = async (req: Request, res: Response) => {
    const userEmail = (req as any).user.email;

    try {
        const user = await User.findOne({ email: userEmail }).select("goals");

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        return res.status(200).json({
            goals: user.goals ?? null,
        });
    } catch (error) {
        console.error("Goals fetch error:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
};

export const updateUserGoals = async (req: Request, res: Response) => {
    const userEmail = (req as any).user.email;
    const parsed = parseGoalsBody(req.body as Partial<GoalsBody>);

    if ("error" in parsed) {
        return res.status(400).json({ error: parsed.error });
    }

    try {
        const updatedUser = await User.findOneAndUpdate(
            { email: userEmail },
            { $set: { goals: parsed.goals } },
            { new: true, runValidators: true }
        ).select("goals");

        if (!updatedUser) {
            return res.status(404).json({ error: "User not found" });
        }

        return res.status(200).json({
            message: "Goals updated successfully",
            goals: updatedUser.goals,
        });
    } catch (error) {
        console.error("Goals update error:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
};
