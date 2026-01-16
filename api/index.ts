import express, {type Request, type Response} from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import {Client} from "@notionhq/client";
import dotenv from "dotenv";

// Uwaga: w ESM w Node/TS czesto zostawia sie .js w sciezkach do plikow lokalnych,
// bo po buildzie w dist beda .js
import {statsRouter} from "../routes/habatica.routes.js";
import {User} from "../models/User.js";
import {authenticateToken} from "../middleware/auth.js";

dotenv.config();

const app = express();

const corsOptions: cors.CorsOptions = {
  origin: ["http://localhost:3000", "http://localhost:4200"],
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());


const notion = new Client({ auth: process.env.NOTION_KEY });

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

const JWT_SECRET = requireEnv("JWT_SECRET");
const NOTION_DATABASE_ID = requireEnv("NOTION_DATABASE_ID");

app.post("/api/login", async (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  const user = await User.findOne({ email });
  if (!user) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const passwordMatch = await bcrypt.compare(password, user.password);
  if (!passwordMatch) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const token = jwt.sign({ email: user.email, userId: user.id }, JWT_SECRET, { expiresIn: "1h" });

  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
  });

  return res.status(200).json({ message: "Login successful", token });
});

app.post("/api/register", async (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({ error: "User already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = new User({
      email,
      password: hashedPassword,
    });

    await newUser.save();

    const token = jwt.sign({ email: newUser.email }, JWT_SECRET, { expiresIn: "1h" });

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
    });

    return res.status(201).json({ message: "User registered successfully", token });

  } catch (error) {
    console.error("Registration error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.put("/api/user/habitica", authenticateToken, async (req: Request, res: Response) => {
  // 1. Pobieramy ID użytkownika z tokena (dzięki middleware authenticateToken)
  // Upewnij się, że w tokenie przy logowaniu zapisujesz _id lub email, który pozwoli znaleźć usera
  const userEmail = (req as any).user.email;

  // 2. Pobieramy nowe dane z body requestu
  const { habiticaUserId, habiticaApiKey } = req.body as {
    habiticaUserId?: string;
    habiticaApiKey?: string;
  };

  // 3. Walidacja - sprawdzamy czy cokolwiek przyszło
  if (!habiticaUserId && !habiticaApiKey) {
    return res.status(400).json({ error: "No settings provided to update" });
  }

  try {
    // 4. Szukamy użytkownika i aktualizujemy pola
    // Używamy { new: true }, aby otrzymać zaktualizowany obiekt (opcjonalne)
    const updatedUser = await User.findOneAndUpdate(
        { email: userEmail }, // Kryterium wyszukiwania (może być też _id)
        {
          $set: {
            habiticaUserId: habiticaUserId,
            habiticaApiKey: habiticaApiKey
          }
        },
        { new: true, runValidators: true } // Opcje
    );

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    // 5. Zwracamy sukces
    return res.status(200).json({
      message: "Habitica settings updated successfully",
    });

  } catch (error) {
    console.error("Settings update error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

function parseCsvQuery(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v) => parseCsvQuery(v));
  }
  if (typeof value === "string") {
    const decoded = decodeURIComponent(value);
    return decoded
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
  }
  return [];
}

type SortField = { property: string; direction: "ascending" | "descending" };

function parseSortQuery(value: unknown): SortField[] {
  if (typeof value !== "string" || !value.trim()) return [];

  return value.split(",").map((sortParam) => {
    const [property, dir] = sortParam.split(":");
    const direction: SortField["direction"] = dir === "desc" ? "descending" : "ascending";
    return { property, direction };
  });
}

app.get("/api/tasks", authenticateToken, async (req: Request, res: Response) => {
  try {
    const priorities = parseCsvQuery(req.query.priorities);
    const statuses = parseCsvQuery(req.query.statuses);
    const sortFields = parseSortQuery(req.query.sort);

    const tasks = await getData(priorities, statuses, sortFields);
    return res.json(tasks);
  } catch (error) {
    console.error("Error fetching tasks:", error);
    return res.status(500).json({ error: "Failed to fetch tasks" });
  }
});

app.get("/api/tasks/stats", authenticateToken, async (req: Request, res: Response) => {
  try {
    const priorities = parseCsvQuery(req.query.priorities);
    const statuses = parseCsvQuery(req.query.statuses);

    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    const range = typeof req.query.range === "string" ? req.query.range : undefined;

    let startDate: Date;
    let endDate: Date;

    if (range) {
      const now = new Date();
      switch (range) {
        case "last_7_days":
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          endDate = now;
          break;
        case "last_30_days":
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          endDate = now;
          break;
        case "this_month":
          startDate = new Date(now.getFullYear(), now.getMonth(), 1);
          endDate = now;
          break;
        default:
          return res.status(400).json({ error: "Invalid range value" });
      }
    } else {
      startDate = from ? new Date(from) : new Date("1970-01-01");
      endDate = to ? new Date(to) : new Date();
    }

    const tasks = await getData(priorities, statuses, []);

    const results = (tasks as any).results as any[] | undefined;
    const list = Array.isArray(results) ? results : [];

    const filtered = list.filter((t) => {
      const updated = new Date(t.last_edited_time);
      return updated >= startDate && updated <= endDate;
    });

    const closed = filtered.filter((t) => t?.properties?.Status?.status?.name === "Done").length;
    const updated = filtered.filter((t) => t?.properties?.Status?.status?.name === "In progress").length;

    return res.json({
      period: { from: startDate, to: endDate },
      stats: { closed, updated },
      total: filtered.length,
    });
  } catch (error) {
    console.error("Error generating stats:", error);
    return res.status(500).json({ error: "Failed to generate stats" });
  }
});

async function getData(priorities: string[], statuses: string[], sortFields: SortField[] = []) {
  const priorityFilters = priorities.map((priority) => ({
    property: "Priority",
    select: { equals: priority },
  }));

  const statusFilters = statuses.map((status) => ({
    property: "Status",
    status: { equals: status },
  }));

  const sorts = sortFields.map(({ property, direction }) => ({
    property,
    direction,
  }));

  const queryOptions: any = {
    database_id: NOTION_DATABASE_ID,
    filter: {
      and: [
        { or: priorityFilters.length ? priorityFilters : [{ property: "Priority", select: { is_not_empty: true } }] },
        { or: statusFilters.length ? statusFilters : [{ property: "Status", status: { is_not_empty: true } }] },
      ],
    },
  };

  if (sorts.length > 0) {
    queryOptions.sorts = sorts;
  }

  return notion.databases.query(queryOptions);
}

// function authenticateToken(req: Request, res: Response, next: NextFunction) {
//   const token = req.headers["authorization"]?.split(" ")[1];
//   if (!token) return res.status(403).json({ error: "No token provided" });
//
//   jwt.verify(token, JWT_SECRET, (err, user) => {
//     if (err) return res.status(403).json({ error: "Invalid token" });
//     (req as any).user = user as JwtPayload;
//     next();
//   });
// }

// (W razie potrzeby: app.use("/api", authenticateToken);)

// Uwaga: zostawiam Twoja sciezke /habatica tak jak masz
app.use("/api/habitica", statsRouter);

export default app;
export { authenticateToken };
