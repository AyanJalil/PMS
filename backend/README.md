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
201 rules over HTTP: no overselling (including two sales at the same moment), expired stock never
sold, prices on old invoices unchanged, sale cost and profit from the batches sold, every deduction linked to its invoice, sales linked to the
prescribing doctor, doctor records without patient names and only the doctor's own, purchase
requests (one row per medicine, status flow, who may see them), customer returns (never more than was sold, stock back, reports net of returns), roles and user management, shifts (the pharmacist starts a morning or evening shift; no sale, return or cash move without one; the next shift starts only after the open one is closed with a count, which is kept as a closing record), the cash drawer balance, double submits recorded once, and logout ending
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
| GET | `/api/sales/next-number` (preview of the next invoice number for the sale screen; numbers are INV-0000, returns RET-0000) | staff |
| GET | `/api/drawer` (open cash drawer with live balance: opening + cash sales - refunds + cash in - out; card, Easypaisa, JazzCash and bank sales are listed per method but not in the drawer); `/api/drawer/history`; `/api/drawer/:id` | staff |
| POST | `/api/drawer/open` `{ shift: morning / evening, openingCash }` (409 while another shift is open); `/api/drawer/moves` `{ type: in / out, amount, note, clientRequestId }`; `/api/drawer/close` `{ countedCash, note }` (the shift owner or an admin) | staff |
| GET | `/api/settings/receipt` (bill text: name, address, phone, licence, footer, footerNote, showBatch; defaults until saved) | staff |
| PUT | `/api/settings/receipt` (same fields; name required, each line has a length limit) | admin |
| POST | `/api/sales/:id/returns` `{ items[{ medicineId, quantity }], reason?, clientRequestId }` (customer return: stock back into the batches sold from, refund at the invoice price) | staff |

Each sale line stores the purchase cost of the batches it was taken from (`unitCost`, `costTotal`).
GET `/api/sales` and `/api/sales/:id` add `profit` and `margin` (profit as % of the sale price) to
each line and sale. Sales made before costs were recorded get the batch's current cost and
`costEstimated: true`.

Returns are kept on the sale (`returns[]`; per line `returnedQty`, `returnedTotal`, `returnedCost`).
Profit, Medicine Sales, doctor records and purchase-request units count a sale net of its returns.
The dashboard counts refunds on the day they were given (`returnsTotal`, `returnsCount`). It takes a period (`from`, `to`, up to two years; `date` still means one day): sales, refunds and the `trend` chart cover it, by day up to a month, by week up to 6 months, then by month (`trendUnit`). The sales list holds the newest 200 (`salesLimited`).

| GET | `/api/doctor-records?from=&to=&doctorId=` | doctor (own, no patients or amounts), admin (any doctor or all) |
| GET | `/api/users/doctors` | staff |
| GET | `/api/purchase-requests/doctors` (each doctor's last-month sales, open requests, last request) | admin |
| GET | `/api/purchase-requests?doctorId=&vendorId=&source=staff|doctor&payment=pending|paid&status=&search=`; GET `/api/purchase-requests/:id` | admin, doctor (own; no bill, payment or prices), vendor (sent to them; no doctor, period or sold quantities; one order has each line's `lastPrice`) |
| POST | `/api/purchase-requests` `{ doctorId, from, to, items[{ medicineId, soldQty, quantity }], note, clientRequestId }` | admin, doctor (own name only) |
| POST | `/api/purchase-requests` without `doctorId`: an order by hand sent straight to a vendor `{ vendorId, items[{ medicineId, quantity } or { newMedicine: { name, company, formula, strength, dosageForm }, quantity }], note, clientRequestId }`; created as ordered, no doctor or period. A new medicine (409 if already in the inventory) gets a reserved `medicineId` and `newMedicine: true`; it is added to the inventory when received, with the bill's cost and a sale price that must be given (422) | admin |
| PUT | `/api/purchase-requests/:id/status` `{ status, ... }`. Vendor orders (`source: staff`, made by the admin): pending → ordered (`vendorId`) → accepted (vendor) → dispatched (vendor, `bill[{ medicineId, unitPrice }]` for every line) → received (`paid: true`, or the payment stays pending; the bill prices become the purchase cost; `prices[{ medicineId, salePrice }]` must give a new sale price for every medicine whose cost changed (422 otherwise), others optional, `updateStock: true` gives stock on the shelf the new cost; saved as `priceUpdates`), or cancelled. Doctor requests (`source: doctor`, made by a doctor): pending → approved → received, or cancelled; no vendor, bill or payment | admin; vendor only accepts, then dispatches, their own |
| PUT | `/api/purchase-requests/:id/payment` `{ paid: true }` (a received vendor order whose bill was left pending) | admin |
| POST | `/api/purchase-requests/:id/stock` `{ stock: [{ medicineId, expiryDate, batchNo?, quantity? }] }` (a vendor order received before receiving added stock; once) | admin |
| GET | `/api/dashboard/summary?from=&to=` (or `?date=`) | staff |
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
