// src/controllers/user.controller.ts
import {Request, Response} from "express";
import {User} from "../models/User.js";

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