const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Client } = require("@notionhq/client");
require("dotenv").config();

const app = express();
const corsOptions = {
  origin: ['http://localhost:3000', 'http://localhost:4200'],
  methods: 'GET,POST,PUT,DELETE',
  allowedHeaders: 'Content-Type,Authorization'};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json());

const users = [{ email: "test@test.pl", password: bcrypt.hashSync("123456", 10) }];
const notion = new Client({ auth: process.env.NOTION_KEY });

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body;
  console.log('body', req.body)

  // Sprawdzenie, czy podano email i hasło
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  const user = users.find((u) => u.email === email);

  // Sprawdzenie, czy użytkownik istnieje
  if (!user) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  // Sprawdzenie hasła (używamy async/await)
  const passwordMatch = await bcrypt.compare(password, user.password);
  if (!passwordMatch) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  // Generowanie tokena JWT
  const token = jwt.sign(
    { email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

  // Można zamiast zwracać token w JSON, wysłać go w ciasteczku HttpOnly
  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production", // w produkcji tylko HTTPS
    sameSite: "Strict",
  });

  res.status(200).json({ message: "Login successful", token });
});

app.get("/api/tasks", async (req, res) => {
  try {
    const prioritiesDec = decodeURIComponent(req.query.priorities);
    const statusesDec = decodeURIComponent(req.query.statuses);

    const sortFields = req.query.sort
      ? req.query.sort.split(",").map(sortParam => {
          const [property, direction] = sortParam.split(":");
          return { property, direction: direction === "desc" ? "descending" : "ascending" };
        })
      : [];
    
    const priorityArray = Array.isArray(prioritiesDec) ? prioritiesDec : prioritiesDec?.split(",") || [];
    const statusArray = Array.isArray(statusesDec) ? statusesDec : statusesDec?.split(",") || [];
    
    const tasks = await getData(priorityArray, statusArray, sortFields);
    res.json(tasks);
  } catch (error) {
    console.error("Error fetching tasks:", error);
    res.status(500).json({ error: "Failed to fetch tasks" });
  }
});

app.get("/api/tasks", async (req, res) => {
  try {
    const prioritiesDec = decodeURIComponent(req.query.priorities);
    const statusesDec = decodeURIComponent(req.query.statuses);

    const sortFields = req.query.sort
      ? req.query.sort.split(",").map(sortParam => {
          const [property, direction] = sortParam.split(":");
          return { property, direction: direction === "desc" ? "descending" : "ascending" };
        })
      : [];
    
    const priorityArray = Array.isArray(prioritiesDec) ? prioritiesDec : prioritiesDec?.split(",") || [];
    const statusArray = Array.isArray(statusesDec) ? statusesDec : statusesDec?.split(",") || [];
    
    const tasks = await getData(priorityArray, statusArray, sortFields);
    res.json(tasks);
  } catch (error) {
    console.error("Error fetching tasks:", error);
    res.status(500).json({ error: "Failed to fetch tasks" });
  }
});

app.get("/api/tasks/stats", async (req, res) => {
  try {
    const prioritiesDec = decodeURIComponent(req.query.priorities || "");
    const statusesDec = decodeURIComponent(req.query.statuses || "");

    const priorityArray = Array.isArray(prioritiesDec) ? prioritiesDec : prioritiesDec?.split(",") || [];
    const statusArray = Array.isArray(statusesDec) ? statusesDec : statusesDec?.split(",") || [];

    const { from, to, range } = req.query;

    let startDate, endDate;

    // Obsługa predefiniowanych zakresów czasu
    if (range) {
      const now = new Date();
      switch (range) {
        case "last_7_days":
          startDate = new Date(now - 7 * 24 * 60 * 60 * 1000);
          endDate = now;
          break;
        case "last_30_days":
          startDate = new Date(now - 30 * 24 * 60 * 60 * 1000);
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
      // Jeśli zakres dat podany ręcznie
      startDate = from ? new Date(from) : new Date("1970-01-01");
      endDate   = to   ? new Date(to)   : new Date();
    }

    // Pobierz taski z istniejącej funkcji getData()
    const tasks = await getData(priorityArray, statusArray, []);

    console.log('tasks: ', tasks.results[0].properties);

    // FIltruj lokalnie po czasie (jeśli getData nie obsługuje czasu)
    const filtered = tasks.results.filter(t => {
      const updated = new Date(t.last_edited_time);
      return updated >= startDate && updated <= endDate;
    });

    // Oblicz statystyki
    const closed = filtered.filter(t => t.properties.Status.status.name === "Done").length;
    const updated = filtered.filter(t => t.properties.Status.status.name === "In progress").length;

    res.json({
      period: { from: startDate, to: endDate },
      stats: {
        closed,
        updated
      },
      total: filtered.length
    });
  } catch (error) {
    console.error("Error generating stats:", error);
    res.status(500).json({ error: "Failed to generate stats" });
  }
});


async function getData(priorities, statuses, sortFields = []) {
  const databaseId = process.env.NOTION_DATABASE_ID;

  const priorityFilters = priorities.map(priority => ({
    property: "Priority",
    select: {
      equals: priority,
    },
  }));

  const statusFilters = statuses.map(status => ({
    property: "Status",
    status: {
      equals: status,
    },
  }));

  // Tworzymy tablicę sortowania tylko jeśli sortFields zawiera jakieś wartości
  const sorts = sortFields.map(({ property, direction }) => ({
    property,
    direction,
  }));

  const queryOptions = {
    database_id: databaseId,
    filter: {
      and: [
        { or: priorityFilters },
        { or: statusFilters },
      ],
    },
  };

  // Dodajemy sortowanie tylko jeśli sortFields nie jest puste
  if (sorts.length > 0) {
    queryOptions.sorts = sorts;
  }

  const response = await notion.databases.query(queryOptions);
  return response;
}


function authenticateToken(req, res, next) {
  const token = req.headers["authorization"]?.split(" ")[1];
  if (!token) return res.status(403).json({ error: "No token provided" });

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: "Invalid token" });
    req.user = user;
    next();
  });
}

module.exports = app;
