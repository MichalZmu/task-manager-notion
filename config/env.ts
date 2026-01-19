import dotenv from "dotenv";
dotenv.config();

export function requireEnv(name: string): string {
    const v = process.env[name];
    if (!v) throw new Error(`Missing env var: ${name}`);
    return v;
}

export const JWT_SECRET = requireEnv("JWT_SECRET");
export const NOTION_DATABASE_ID = requireEnv("NOTION_DATABASE_ID");
export const NOTION_KEY = requireEnv("NOTION_KEY");
export const NODE_ENV = process.env.NODE_ENV || "development";