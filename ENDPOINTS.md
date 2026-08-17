# API endpoints

Base path: `/api`

Most endpoints require JWT authentication:

```http
Authorization: Bearer <token>
```

The token is returned by `POST /api/login` and `POST /api/register`.

## Auth

### POST `/api/register`

Creates a user account.

Auth: no

Body:

```json
{
  "email": "user@example.com",
  "password": "secret"
}
```

Responses:

- `201` `{ "message": "User registered successfully", "token": "..." }`
- `400` missing email or password
- `409` user already exists
- `500` internal server error

### POST `/api/login`

Logs in an existing user.

Auth: no

Body:

```json
{
  "email": "user@example.com",
  "password": "secret"
}
```

Responses:

- `200` `{ "message": "Login successful", "token": "..." }`
- `400` missing email or password
- `401` invalid credentials

## User

### PUT `/api/user/habitica`

Updates Habitica credentials for the authenticated user.

Auth: yes

Body:

```json
{
  "habiticaUserId": "habitica-user-id",
  "habiticaApiKey": "habitica-api-token"
}
```

At least one field is required.

Responses:

- `200` `{ "message": "Habitica settings updated successfully" }`
- `400` no settings provided
- `401` missing token
- `403` invalid token
- `404` user not found
- `500` internal server error

### GET `/api/user/goals`

Returns goal settings for the authenticated user.

Auth: yes

Responses:

```json
{
  "goals": {
    "dailyTarget": 5,
    "todoTarget": 3,
    "focusMinutesTarget": 120,
    "consistencyDaysTarget": 7
  }
}
```

`goals` can be `null` if no goals have been saved.

### PUT `/api/user/goals`

Updates goal settings for the authenticated user.

Auth: yes

Body:

```json
{
  "dailyTarget": 5,
  "todoTarget": 3,
  "focusMinutesTarget": 120,
  "consistencyDaysTarget": 7
}
```

All values must be non-negative integers.

Responses:

- `200` `{ "message": "Goals updated successfully", "goals": { ... } }`
- `400` invalid goal fields
- `404` user not found
- `500` internal server error

### POST `/api/user/goals`

Same behavior as `PUT /api/user/goals`.

## Notion tasks

### GET `/api/tasks`

Returns tasks from the configured Notion database.

Auth: yes

Query parameters:

- `priorities` optional comma-separated list, matched against Notion `Priority` select values
- `statuses` optional comma-separated list, matched against Notion `Status` status values
- `sort` optional comma-separated list of `property:direction` values, where `direction` can be `asc` or `desc`

Examples:

```http
GET /api/tasks
GET /api/tasks?priorities=High,Medium
GET /api/tasks?statuses=Done,In%20progress
GET /api/tasks?sort=Priority:desc,Name:asc
```

Response:

- `200` raw Notion database query response
- `500` `{ "error": "Failed to fetch tasks" }`

### GET `/api/tasks/stats`

Returns task stats calculated from the Notion database.

Auth: yes

Query parameters:

- `range` optional: `last_7_days`, `last_30_days`, `this_month`
- `from` optional date string, used when `range` is not provided
- `to` optional date string, used when `range` is not provided
- `priorities` optional comma-separated list
- `statuses` optional comma-separated list

Examples:

```http
GET /api/tasks/stats?range=last_7_days
GET /api/tasks/stats?from=2026-08-01&to=2026-08-17
```

Response:

```json
{
  "period": {
    "from": "2026-08-01T00:00:00.000Z",
    "to": "2026-08-17T00:00:00.000Z"
  },
  "stats": {
    "closed": 4,
    "updated": 2
  },
  "total": 10
}
```

## Habitica

### GET `/api/habitica/daily`

Returns daily Habitica stats for dailies and todos.

Auth: yes

Query parameters:

- `date` optional, format `YYYY-MM-DD`; defaults to today
- `timezone` optional; defaults to `Europe/Warsaw`
- `includeTasks` optional: `0` or `1`; when `1`, includes task lists

Example:

```http
GET /api/habitica/daily?date=2026-08-17&timezone=Europe/Warsaw&includeTasks=1
```

Response:

```json
{
  "date": "2026-08-17",
  "timezone": "Europe/Warsaw",
  "daily": {
    "done": 2,
    "remaining": 3,
    "total": 5
  },
  "todos": {
    "done": 1,
    "remaining": 4,
    "total": 5
  },
  "tasks": {
    "daily": [],
    "todos": []
  }
}
```

### GET `/api/habitica/tasks`

Returns Habitica tasks for the authenticated user.

Auth: yes

Query parameters:

- `type` optional: `habits`, `dailys`, `todos`, `rewards`
- `status` optional: `active`, `completed`

Examples:

```http
GET /api/habitica/tasks
GET /api/habitica/tasks?type=todos&status=active
```

Response:

```json
[
  {
    "id": "task-id",
    "type": "todo",
    "text": "Example todo",
    "notes": "",
    "completed": false,
    "tags": [],
    "isDue": true,
    "createdAt": "2026-08-17T08:00:00.000Z",
    "date": "2026-08-17T00:00:00.000Z",
    "value": 0
  }
]
```

### POST `/api/habitica/tasks/:taskId/complete`

Marks a Habitica todo as completed.

Auth: yes

Path parameters:

- `taskId` Habitica task id

Behavior:

- Verifies that `taskId` belongs to the authenticated user's Habitica `todos`.
- If the todo is already completed, returns it without scoring it again.
- If it is active, calls Habitica score `up`, which completes a todo.

Example:

```http
POST /api/habitica/tasks/abc123/complete
```

Response:

```json
{
  "task": {
    "id": "abc123",
    "type": "todo",
    "text": "Example todo",
    "notes": "",
    "completed": true,
    "tags": [],
    "date": "2026-08-17T00:00:00.000Z",
    "value": 1
  },
  "alreadyCompleted": false
}
```

Responses:

- `200` completed todo or already completed todo
- `400` invalid `taskId`
- `401` missing token
- `403` invalid token
- `404` todo not found
- `500` internal server error or Habitica API error

### POST `/api/habitica/webhook`

Receives Habitica webhook events and stores scored task events.

Auth: no

Body:

```json
{
  "type": "scored",
  "direction": "up",
  "task": {
    "id": "task-id",
    "text": "Task name",
    "type": "todo",
    "value": 1
  },
  "user": {
    "_id": "habitica-user-id"
  }
}
```

Behavior:

- Payloads that do not match the expected shape are acknowledged with `200 OK`.
- Events for a different Habitica user than `HABITICA_USER_ID` are ignored.
- `type: "scored"` events are saved in MongoDB.

Responses:

- `200` `{ "status": "success" }`, `OK`, or `Ignored`

### GET `/api/habitica/history`

Returns stored Habitica webhook events.

Auth: no

Query parameters:

- `limit` optional number; defaults to `50`
- `type` optional: `daily`, `todo`, `habit`

Example:

```http
GET /api/habitica/history?limit=25&type=todo
```

Response:

```json
{
  "count": 1,
  "data": [
    {
      "habiticaId": "task-id",
      "text": "Task name",
      "type": "todo",
      "direction": "up",
      "value": 0,
      "createdAt": "2026-08-17T08:00:00.000Z"
    }
  ]
}
```

## Not mounted

The file `routes/settings.routes.ts` defines `POST /api/user/settings`, but this router is not mounted in `api/index.ts`, so the endpoint is not currently available through the app.
