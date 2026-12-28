# Pharmacy Management System — Backend

Same stack and layout as the HVAC API: Node + Express 4 + MongoDB (Mongoose 8), JWT in the
`x-auth-token` header backed by a `Session` collection, bcrypt, dotenv, cors, nodemon, Swagger at
`/api-docs`.

```
app.js                 Express app, routes mounted under /api
configs/               app.config.js (env), db.js (connection, transaction support)
constants/             roles, statuses, dosage forms
models/                Mongoose models (User, Session, Medicine, Patient, Sale, PurchaseRequest, ...)
routes/*Routes.js      URL -> role check -> controller (with swagger comments)
controllers/*Controller/index.js
middleware/            authMiddleware (token + session), roleMiddleware, errorHandler
helpers/               stock.js (sales and stock rules), http, validate, dates, txn, ...
data/seed.js           sample data
scripts/               localMongo, seed, smokeTest
```

## Run locally

```bash
npm install
cp .env.example .env          # then set JWT_SECRET (a .env for development is already there)

npm run db:local              # terminal 1: MongoDB on 127.0.0.1:27017, no install needed
npm run seed                  # once: sample data (npm run seed -- --reset to start over)
npm run demo:add              # optional: add sample sales, patients and purchase requests to a DB already in use (backs up to .backups/, deletes nothing, runs once)
npm run dev                   # terminal 2: API on http://localhost:3000
```

Then start the frontend (`../frontend`, `npm run dev`) and sign in:

| Role | Email | Password |
| --- | --- | --- |
| Admin (pharmacy work + user management) | admin@pharmacy.com | admin123 |
| Pharmacist | pharmacist@pharmacy.com | pharma123 |
| Doctor | doctor@pharmacy.com | doctor123 |
| Doctor (second) | hina@pharmacy.com | doctor123 |

`npm run db:local` keeps its data in `.mongo-data/`. For Atlas or your own MongoDB, put its URI
in `MONGODB_URI` instead. A replica set (Atlas, or `db:local`) is preferred so a sale is one
transaction; on a standalone mongod the API still keeps stock correct by using conditional
updates and undoing a failed sale's partial changes.

## Tests

```bash
npm run smoke
```

Starts throwaway in-memory databases (one with transactions, one without), seeds them, and checks
76 rules over HTTP: no overselling (including two sales at the same moment), expired stock never
sold, prices on old invoices unchanged, sale cost and profit from the batches sold, every deduction linked to its invoice, sales linked to the
prescribing doctor, doctor records without patient names and only the doctor's own, purchase
requests (one row per medicine, status flow, who may see them), roles and user management, double submits recorded once, and logout ending
the token.

## API

Every response is `{ success, message, data }`; errors are `{ success: false, message, data: null }`
with status 401 / 403 / 404 / 409 / 422. Full list with parameters: http://localhost:3000/api-docs.

| Method | URL | Who |
| --- | --- | --- |
| POST | `/api/auth/login`, `/api/auth/logout`; GET `/api/auth/me` | all |
| GET | `/api/medicines`, `/api/medicines/:id` | staff, doctor (no costs) |
| POST / PUT | `/api/medicines`, `/api/medicines/:id` | staff |
| POST | `/api/medicines/:id/receive`; GET `/api/medicines/:id/movements` | staff |
| GET / POST | `/api/patients` | staff, doctor |
| PUT | `/api/patients/:id`; GET `/api/patients/:id/history` | staff |
| GET / POST | `/api/sales` (`?doctorId=`; POST takes optional `patientId`, `doctorId`); GET `/api/sales/:id` | staff |
| GET | `/api/sales/by-medicine?from=&to=&search=&company=` (one row per medicine: company, quantity, cost, sale, profit, margin; default today) | staff |

Each sale line stores the purchase cost of the batches it was taken from (`unitCost`, `costTotal`).
GET `/api/sales` and `/api/sales/:id` add `profit` and `margin` (profit as % of the sale price) to
each line and sale. Sales made before costs were recorded get the batch's current cost and
`costEstimated: true`.

| GET | `/api/doctor-records?from=&to=&doctorId=` | doctor (own, no patients or amounts), staff (any doctor or all) |
| GET | `/api/users/doctors` | staff |
| GET | `/api/purchase-requests/doctors` (each doctor's last-month sales, open requests, last request) | staff |
| GET | `/api/purchase-requests?doctorId=&status=&search=`; GET `/api/purchase-requests/:id` | staff, doctor (own) |
| POST | `/api/purchase-requests` `{ doctorId, from, to, items[{ medicineId, soldQty, quantity }], note, clientRequestId }` | staff |
| PUT | `/api/purchase-requests/:id/status` (pending → ordered → received, or cancelled) | staff |
| GET | `/api/dashboard/summary?date=` | staff |
| GET / POST | `/api/users` (`?search=&role=`) | admin |
| PUT | `/api/users/:id` (name, email, role, isActive); `/api/users/:id/password` | admin |

"staff" = admin or pharmacist. Changing a user's role, disabling them or setting a new password ends their sessions; an admin cannot change their own role or disable themselves.

New users: there is no public sign-up. An admin adds doctors, pharmacists and other admins on the
**User Management** screen (`/api/users`).

## Deploy on Vercel (with MongoDB Atlas)

`api/index.js` runs the whole API as one Vercel function; `vercel.json` sends every path to it.

1. MongoDB Atlas: create a free cluster, a database user, and allow `0.0.0.0/0` under Network Access
   (Vercel has no fixed IPs). Copy the connection string and add the database name:
   `mongodb+srv://USER:PASS@cluster0.xxxxx.mongodb.net/pharmacy?retryWrites=true&w=majority`
2. Seed it once from your machine: set `MONGODB_URI` in `.env` to that string and run `npm run seed`.
3. Vercel → New Project → this repo, Root Directory `backend`, Framework "Other". Environment variables:
   `MONGODB_URI`, `JWT_SECRET` (long random string), `NODE_ENV=production`, `APP_TZ=Asia/Karachi`,
   `CORS_ORIGINS` (the frontend's Vercel URL, e.g. `https://pms-frontend.vercel.app`),
   `MONGOMS_DISABLE_POSTINSTALL=1` (skips the local test database download).
4. Check `https://<backend>.vercel.app/health` returns `{"status":"ok"}`.
