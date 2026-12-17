# CaterPro Server

REST API for **CaterPro**, a catering service management platform that connects customers with
catering businesses.

> Work in progress. Live URL, features and the full package list are added as they are built.

## Tech
Express, TypeScript, MongoDB

## Run locally
```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev
```

## Environment
See `.env.example`. `IMGBB_API_KEY` is optional: without it, image uploads answer 503 and users paste image URLs instead.

## Scripts
| Script | What it does |
| --- | --- |
| `npm run dev` | Starts the API with reload on change |
| `npm run build` / `npm start` | Compiles to `dist/` and runs it |
| `npm run seed:categories` | Adds the five starter catering categories (skips ones that exist) |

## API
Protected routes need `Authorization: Bearer <JWT>`, where the JWT comes from BetterAuth on the client
(`/api/auth/token`). Errors are JSON: `{ "success": false, "message": "..." }`.

### Categories
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/categories` | Anyone | With `packageCount` of public packages |
| GET | `/api/categories/:id` | Anyone | |
| POST | `/api/categories` | Admin | `name`, `description`, `icon`, optional `image` |
| PATCH | `/api/categories/:id` | Admin | Names are unique, case-insensitive |
| DELETE | `/api/categories/:id` | Admin | Refused (409) while packages use it |

### Packages
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/packages` | Anyone | `search`, `category`, `minPrice`, `maxPrice`, `sort` (`newest`, `price_asc`, `price_desc`), `page`, `limit` (max 24) |
| GET | `/api/packages/manage` | Manager, admin | Managers get their own; admins get all. `search`, `category`, `status`, `manager`, `page`, `limit` |
| GET | `/api/packages/:id` | Anyone | Owners and admins also see unavailable or hidden packages |
| POST | `/api/packages` | Manager | Full package with `menuItems` |
| PATCH | `/api/packages/:id` | Owner, admin | Replaces the package details and menu |
| PATCH | `/api/packages/:id/availability` | Owner, admin | `{ "isAvailable": boolean }` |
| PATCH | `/api/packages/:id/visibility` | Admin | `{ "hiddenByAdmin": boolean }` |
| DELETE | `/api/packages/:id` | Owner, admin | Soft delete: bookings keep their history |

Public lists only show packages that are available, not hidden by an admin, not deleted, and whose
manager account is active.

### Uploads
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/api/uploads/image` | Signed in | `multipart/form-data` field `image`, JPG/PNG/WebP/GIF up to 2 MB; returns `{ url }` |
