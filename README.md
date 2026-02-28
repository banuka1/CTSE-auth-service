# Auth Service — Task Management System

Handles user registration, login, JWT issuance, and token validation for all other services.

## Architecture Role

```
  Client
    │
    ├─ POST /register ──▶ Auth Service ──▶ User Service (create profile)
    ├─ POST /login    ──▶ Auth Service (issues JWT)
    │
    └─ Any request with Bearer token
            │
            ▼
    User / Task / Notification Service
            │
            └─ POST /api/auth/validate ──▶ Auth Service (verifies JWT)
```

Auth Service is the **single source of truth** for token validity. Every other service delegates token verification here rather than holding the JWT secret themselves.

## Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health` | None | Health check |
| GET | `/api-docs` | None | Swagger UI |
| POST | `/api/auth/register` | None | Register new user |
| POST | `/api/auth/login` | None | Login, receive tokens |
| POST | `/api/auth/validate` | Internal secret | Validate JWT (for other services) |
| POST | `/api/auth/refresh` | None | Refresh access token |
| POST | `/api/auth/logout` | JWT | Revoke refresh token |

## Security Features

- **bcrypt (cost 12)** — passwords never stored in plaintext
- **Account lockout** — locked for 15 min after 5 failed login attempts
- **Refresh token rotation** — each use issues a new token; old one is revoked
- **Token revocation list** — refresh tokens stored server-side; logout truly invalidates them
- **Consistent error messages** — login never reveals whether an email exists
- **Strict rate limiting** — 20 requests per 15 min on all auth endpoints
- **Internal secret** — `/validate` only reachable by other services, not the public internet

## Local Development

```bash
cp .env.example .env
# Fill in MONGODB_URI, JWT_SECRET, JWT_REFRESH_SECRET, INTERNAL_SERVICE_SECRET

npm install
npm run dev
# Open http://localhost:3002/api-docs
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `PORT` | Server port (default: 3002) |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `JWT_SECRET` | Secret for signing access tokens (min 32 chars) |
| `JWT_EXPIRES_IN` | Access token TTL (e.g. `1h`) |
| `JWT_REFRESH_SECRET` | Secret for signing refresh tokens (min 32 chars) |
| `JWT_REFRESH_EXPIRES_IN` | Refresh token TTL (e.g. `7d`) |
| `USER_SERVICE_URL` | Base URL of the User Service |
| `INTERNAL_SERVICE_SECRET` | Shared secret for inter-service calls |

## Docker

```bash
docker build -t auth-service .
docker run --rm -p 3002:3002 --env-file .env auth-service
```
