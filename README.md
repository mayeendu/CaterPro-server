# CaterPro Server

REST API for **CaterPro**, a catering service management platform that connects customers with catering businesses. The
web client is [CaterPro-client](https://github.com/mayeendu/CaterPro-client).

**Live API:** https://caterpro-api.vercel.app

**Live site:** https://caterpro-seven.vercel.app

## Key features
- Packages, categories and menus with public search, filters, sorting and pagination.
- Bookings with a status workflow (pending, confirmed, preparation, in progress and completed, or rejected and cancelled),
  checked by role at every step.
- Stripe Checkout payments, confirmed both by the success page and by a signed webhook, plus PDF quotations.
- Role-based access for customers, catering managers and admins, using JWTs from BetterAuth verified against its JWKS.
- Dashboard statistics, admin user management, reviews, wishlists, in-app and email notifications, a contact form, and
  the Gemini-powered CaterPro Assistant.

## Tech and npm packages
| Package | Used for |
| --- | --- |
| `express` | HTTP server and routing |
| `typescript`, `tsx` | Types, and running TypeScript in development |
| `mongodb` | Database driver |
| `zod` | Request validation |
| `jose` | Verifying BetterAuth JWTs against its JWKS |
| `cors` | Allowing the client's origin |
| `dotenv` | Loading `.env` |
| `multer` | Image uploads (forwarded to ImgBB) |
| `stripe` | Checkout sessions, webhooks and refunds |
| `@google/genai` | The Gemini assistant |
| `nodemailer` | Email notifications |
| `pdfkit` | PDF quotations |
## Run locally
```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev
```

## Environment
See `.env.example`. `IMGBB_API_KEY` is optional: without it, image uploads answer 503 and users paste image URLs instead.

### Stripe payments
1. Put your test secret key (`sk_test_...`) in `STRIPE_SECRET_KEY`. Without it, `POST /api/payments/checkout` answers 503.
2. Local webhooks: run `stripe listen --forward-to localhost:5000/api/payments/webhook` and put the `whsec_...` it prints in
   `STRIPE_WEBHOOK_SECRET`. In production, add an endpoint for `https://<api-host>/api/payments/webhook` in the Stripe
   dashboard with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `checkout.session.expired` and `charge.refunded`.
3. The first `CLIENT_URL` is where Stripe sends customers back to, so list the live site first.

Payments are verified on the server twice over: the success page asks the API, which asks Stripe; the webhook does the
same. Either one settles the payment, and only once. Charges are in BDT by default (`STRIPE_CURRENCY`). One online
payment can be at most ৳9,99,999 (Stripe's 8-digit limit), so bookings above that are refused when they are made.

### CaterPro Assistant (Gemini)
Put a key from Google AI Studio in `GEMINI_API_KEY`. The model is `gemini-3.8-flash` unless `GEMINI_MODEL` says
otherwise. Without a key, `POST /api/assistant/chat` answers 503 and the rest of the site works as normal.

The key stays on this server. Gemini never sees the database directly: it calls two tools, `search_packages` and
`get_package_details`, which return only bookable packages (available, not hidden, caterer active). Totals for a guest
count are worked out here, not by the model, and the package cards sent to the browser come from the database and only for
packages the reply names. The endpoint allows 30 messages per visitor every 10 minutes.

### Email notifications
Optional. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` (any SMTP provider;
for Gmail use `smtp.gmail.com`, port 465, `SMTP_SECURE=true` and an app password). Emails go out when a booking request
is submitted (customer and caterer), when the caterer accepts it and the quotation is ready (customer), and when a payment
is completed (customer and caterer). Every email is also an in-app notification. Without `SMTP_HOST`, only the in-app
notifications are sent. Emails are sent in the background and never to deactivated accounts.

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
| GET | `/api/packages/featured` | Anyone | Up to 6 public packages, most booked first (cancelled and rejected bookings don't count), then newest |
| GET | `/api/packages/manage` | Manager, admin | Managers get their own; admins get all. `search`, `category`, `status`, `manager`, `page`, `limit` |
| GET | `/api/packages/:id` | Anyone | Includes `rating: { average, count }`. Owners and admins also see unavailable or hidden packages |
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

### Bookings
All routes need a signed-in user. Lists and details are scoped: customers see their own bookings, managers the bookings for
their packages, admins all. A booking outside your scope is a 404.

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/api/bookings` | Customer | `packageId, eventType, eventDate (YYYY-MM-DD), location, guestCount, specialInstructions?`. The total is price per person × guests from the database; any amount sent is ignored |
| GET | `/api/bookings` | Signed in | `status` (comma list), `paymentStatus`, `awaitingPayment`, `search`, `manager` (admin), `issues` open/any (reported problems), `from`/`to`, `sort` newest/event_asc/event_desc, `page`, `limit` ≤ 50 |
| GET | `/api/bookings/calendar` | Manager, admin | `from`, `to` (YYYY-MM-DD, at most 45 days apart). Accepted bookings (confirmed to completed) by event date; managers see their own |
| GET | `/api/bookings/:id` | Signed in | Adds `allowedTransitions`, `canCancel` and `awaitingPayment` for the caller |
| GET | `/api/bookings/:id/quotation` | Signed in | PDF quotation once the caterer has accepted the booking (409 before). Same visibility as the booking |
| PATCH | `/api/bookings/:id/status` | Manager (owner) | `{ status, note? }`: confirmed or rejected from pending, then preparation, in_progress, completed. Never sets payment |
| PATCH | `/api/bookings/:id/cancel` | Customer (pending only), admin (any active) | `{ reason? }` |
| POST | `/api/bookings/:id/issues` | Customer, manager (own booking) | `{ reason, message }`: reports a problem; admins are notified. One open report per person per booking. Each person sees only their own reports |
| PATCH | `/api/bookings/:id/issues/:issueId/resolve` | Admin | `{ resolution }`: closes the report and notifies the reporter |

### Payments
All routes except the webhook need a signed-in user. Lists, summary and details are scoped like bookings.

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/api/payments/checkout` | Customer | `{ bookingId }`. Only for a completed, unpaid booking. Reuses an open checkout; returns `{ url, transactionId }` |
| POST | `/api/payments/verify` | Customer | `{ sessionId }` from the success URL. Asks Stripe and settles the payment; returns the transaction status |
| POST | `/api/payments/webhook` | Stripe | Signed with `STRIPE_WEBHOOK_SECRET` |
| GET | `/api/payments` | Signed in | `status` pending/paid/failed/refunded, `search` (transaction ID, package, customer), `manager` (admin), `page`, `limit` |
| GET | `/api/payments/summary` | Signed in | Totals by status and the completed bookings still awaiting payment |
| GET | `/api/payments/:id` | Signed in | One transaction with customer, caterer and event |

### Dashboard stats
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/stats/overview` | Signed in | Shaped by role. Customer: booking totals, amount paid, awaiting payment, recent bookings. Manager: package, request, event and revenue totals, 12-month revenue, status distribution, popular packages, upcoming events. Admin: platform totals plus bookings per caterer. All computed with MongoDB aggregation (`$facet`, `$group`, `$lookup`); months are in Asia/Dhaka time |
| GET | `/api/stats/public` | Anyone | `{ packages, caterers, categories, completedEvents, reviews, averageRating }` for the home and About pages. Cached for 5 minutes |

### Admin users
Admin only.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/admin/users` | `role`, `status`, `search` (name or email), `page`, `limit`. Includes package and booking counts and the business name |
| GET | `/api/admin/users/:id` | Account, business profile, bookings by status, amount paid or received, packages, recent bookings |
| PATCH | `/api/admin/users/:id/status` | `{ status: "active" \| "inactive" }`. Not for yourself or other admins. Deactivating ends the user's sessions; their packages leave the catalogue |
| PATCH | `/api/admin/users/:id/role` | `{ role: "manager" \| "admin" }`, customers only. The user is notified |

### Business profile
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/manager-profile/me` | Manager | `null` until saved |
| PUT | `/api/manager-profile/me` | Manager | `{ businessName, description, phone, address, image }`. Shown on packages and bookings |

### Assistant
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/api/assistant/chat` | Anyone | `{ messages: [{ role: "user" \| "assistant", text }] }`, last one from the user, at most 1000 characters. Uses the last 12 messages. Returns `{ text, packages }` |

### Reviews
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/reviews?packageId=` | Anyone | `page`, `limit` (max 20). Returns items plus `average`, `byRating` and `total` |
| GET | `/api/reviews/featured` | Anyone | Up to 6 recent 4 and 5 star reviews for the home page testimonials |
| POST | `/api/reviews` | Customer | `{ bookingId, rating 1-5, comment 10-600 }`. Only for the customer's own booking once it is completed and paid; one review per booking. Notifies the caterer |
| DELETE | `/api/reviews/:id` | Admin | Removes a review |

Reviews by deactivated accounts are not shown. Booking details include `review` and `canReview`.

### Contact
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/api/contact` | Anyone | `{ name, email, phone?, topic: general \| booking \| partner \| feedback, message }`. Saved to `contactMessages` and sent to admins as a notification. 5 messages per hour per IP |

### Wishlist
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/wishlist` | Customer | Saved packages as cards, newest first, each with `available` (false when paused, hidden or the caterer is deactivated) |
| GET | `/api/wishlist/ids` | Customer | Ids of saved packages |
| PUT | `/api/wishlist/:packageId` | Customer | Saves a bookable package; saving twice is fine. At most 100 |
| DELETE | `/api/wishlist/:packageId` | Customer | |

### Notifications
| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/notifications` | Signed in | Newest first, `limit` (default 15); returns `{ items, unread }` |
| PATCH | `/api/notifications/:id/read` | Signed in | Own notifications only |
| PATCH | `/api/notifications/read-all` | Signed in | |

## Deploying (Vercel)
The app is exported from `src/index.ts` (`export default app`), so Vercel runs it as a serverless Express function with no
extra config. On Vercel the server doesn't call `listen`: it connects to MongoDB on the first request and reuses the
connection after that.

1. Import this repository as a new Vercel project. The framework preset is detected as Express.
2. Set the variables from `.env.example`. In production `CLIENT_URL` and `BETTER_AUTH_URL` are both the live site's URL,
   and `DB_NAME` must match the client's.
3. In MongoDB Atlas, allow connections from anywhere (`0.0.0.0/0`), because Vercel functions have no fixed IP.
4. Add the Stripe webhook endpoint `https://<api-host>/api/payments/webhook` (events listed above) and put its signing
   secret in `STRIPE_WEBHOOK_SECRET`.
5. Run `npm run seed:categories` once against the production database (with the production `MONGODB_URI` in `.env`).

Any other Node host works too: `npm run build`, then `npm start`.
