import { Router } from "express";
import {authenticateToken} from "../middleware/auth.js";
import {User} from "../models/User.js";
import {encrypt} from "../utils/crypto.js";
import { Request, Response } from 'express';

export const settingsRouter = Router();

interface SettingsBody {
    habiticaKey: string;
}

settingsRouter.post("/api/user/settings", authenticateToken, async (req: Request, res: Response) => {
    const { habiticaKey } = req.body as SettingsBody;
    const userEmail = (req as any).userEmail;

    try {
        const encryptedKey = encrypt(habiticaKey);

        // Szukamy po emailu i aktualizujemy pole habiticaApiKey
        const updatedUser = await User.findOneAndUpdate(
            { email: userEmail },
            { habiticaApiKey: encryptedKey },
            { new: true } // Zwróć zaktualizowany obiekt
        );

        if (!updatedUser) return res.status(404).json({ error: "User not found" });

        return res.status(200).json({ message: "Klucz został zapisany bezpiecznie!" });
    } catch (err) {
        return res.status(500).json({ error: "Błąd serwera podczas zapisu" });
    }
});
