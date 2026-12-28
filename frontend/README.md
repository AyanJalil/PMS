# Pharmacy Management System — Frontend

Same stack and structure as `HVAC_frontend`: Vite + React 18 + TypeScript, Tailwind (TailAdmin theme),
zustand (persisted `auth-storage`), axios `request()` in `src/services/config.ts`, `lazyRoute` code
splitting, `DefaultLayout` with Sidebar + Header, react-data-table-component (`GlobalTable`),
headlessui dialogs, react-toastify.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build
npm run typecheck
```

## Backend

By default the app talks to the API in `../backend` at `http://localhost:3000/api/` (`api` in
`src/services/config.ts`). Start it first; see `../backend/README.md`.

| Role | Email | Password |
| --- | --- | --- |
| Admin (pharmacy work + user management) | admin@pharmacy.com | admin123 |
| Pharmacist | pharmacist@pharmacy.com | pharma123 |
| Doctor | doctor@pharmacy.com | doctor123 |

## Demo mode (no backend)

Set `USE_MOCK = true` in `src/services/config.ts` and every API call is answered by
`src/services/mock/` in the browser (localStorage), with the same URLs and responses as the backend.
**Reset demo data** in the user menu starts it over.

## Screens

Roles: **admin** (all pharmacy screens + user management), **pharmacist** (pharmacy screens), **doctor**
(doctor portal). "staff" below means admin or pharmacist.

| Role | Path | Screen |
| --- | --- | --- |
| both | `/signin` | Login, redirects by role |
| staff | `/` | Dashboard: daily sales, sales list, stock summary, low stock, expired / near expiry, 7-day chart |
| staff | `/medicines`, `/medicines/:id` | Inventory: add/edit/search, prices, receive stock (batch + expiry), batches, price history, stock movements |
| staff | `/patients`, `/patients/:id` | Patients: create/search, patient-wise history |
| staff | `/sales/new` | Keyboard point of sale: medicine search, quantities, doctor (F4), patient (F8), pay (F10), print |
| staff | `/sales` | All sales / invoices by date range |
| staff | `/medicine-sales` | Medicine Sales: one row per medicine sold in a period (today, this month, last month, 3 months, custom) with company, quantity, original cost, sale, profit and margin; company filter and search |
| staff | `/purchase-requests` | Doctors list (last month units, open requests) and all purchase requests |
| staff | `/purchase-requests/doctor/:doctorId` | One doctor's sales by period (last month, 3 months, custom): one row per medicine with quantity sold; tick and create a purchase request |
| admin | `/users` | User management: add doctors / pharmacists / admins, edit role, enable/disable, set new password |
| staff | `/invoice/:id` | Invoice view + print (`?print=1` prints at once) |
| doctor | `/catalogue` | Available medicines, search by name / company / formula |
| doctor | `/orders` | My Orders: medicines the pharmacy sold on their prescriptions (no patient names) |
| doctor | `/purchase-requests` | Their own purchase requests and status (read only) |
| both | `/purchase-requests/:id` | Request sheet by company (sold, to buy), history; staff mark ordered / received / cancelled |

## API contract

Every response is `{ success: boolean, message?: string, data: T }`. Auth token goes in the
`x-auth-token` header. Types are in `src/types/index.ts`; the reference implementation (validation
and rules) is `src/services/mock/server.ts`.

| Method | URL | Roles | Notes |
| --- | --- | --- | --- |
| POST | `auth/login` | public | `{ email, password }` → `{ token, user }` |
| POST | `auth/logout` | both | |
| GET | `medicines?search=&field=any\|name\|company\|formula&filter=all\|available\|low\|out\|near_expiry\|expired` | both | Doctors get `purchaseCost` = 0 and no price history |
| GET | `medicines/:id` | both | Includes computed `availableQty`, `expiredQty`, `nearExpiryQty`, `nearestExpiry`, `isLowStock` |
| POST | `medicines` | staff | Optional `openingBatch { batchNo, expiryDate, quantity }` |
| PUT | `medicines/:id` | staff | Price change appended to `priceHistory` |
| POST | `medicines/:id/receive` | staff | `{ batchNo, expiryDate, quantity, purchaseCost?, note? }` |
| GET | `medicines/:id/movements` | staff | Stock ledger; sale rows carry `refId` / `refNo` (invoice) |
| GET / POST | `patients?search=` / `patients` | both | Duplicate name+phone or ID → 409 |
| PUT | `patients/:id` | staff | |
| GET | `patients/:id/history` | staff | `{ patient, sales }` |
| GET | `sales?date=&from=&to=&search=` | staff | |
| GET | `sales/:id` | staff | |
| POST | `sales` | staff | `{ patientId?, doctorId?, items[{ medicineId, quantity }], clientRequestId }` |
| GET | `sales/by-medicine?from=&to=&search=&company=` | staff | See `MedicineSalesReport` type |
| GET | `doctor-records?from=&to=&doctorId=` | both | Doctor: own, without patients / amounts |
| GET | `users/doctors` | staff | Active doctors |
| GET | `purchase-requests/doctors` | staff | See `DoctorRequestSummary` type |
| GET | `purchase-requests?doctorId=&status=&search=` | both | Doctor: own only |
| GET | `purchase-requests/:id` | both | Doctor: own only (403) |
| POST | `purchase-requests` | staff | `{ doctorId, from, to, items[{ medicineId, soldQty, quantity }], note, clientRequestId }` |
| PUT | `purchase-requests/:id/status` | staff | `{ status }` pending → ordered → received, or cancelled |
| GET | `dashboard/summary?date=` | staff | See `DashboardSummary` type |
| GET | `users?search=&role=` | admin | Accounts without passwords |
| POST | `users` | admin | `{ name, email, role, password }` |
| PUT | `users/:id` | admin | `{ name, email, role, isActive }`; not own role / own account |
| PUT | `users/:id/password` | admin | `{ password }` (min 6) |

### Rules the backend must keep

- Only `POST sales` reduces stock, inside one transaction with the sale, invoice and stock movements.
  Purchase requests never change stock; deliveries are entered with "Receive stock".
- Stock is deducted first-expiry-first-out from non-expired batches only; expired stock is never sold.
- Reject any line asking for more than the available quantity (409).
- Each sale line stores `unitPrice` at the time of sale; later price edits never change old invoices.
- A repeated `clientRequestId` returns the record the first call created, so double submits are harmless.
- Doctors cannot touch inventory, sales, invoices, or change purchase requests (403), and their
  record never contains patient details.

## Deploy on Vercel

Vercel → New Project → this repo, Root Directory `frontend`, Framework "Vite" (build `npm run build`,
output `dist`). Environment variable `VITE_API_URL` = the backend's address with `/api/`, e.g.
`https://pms-backend.vercel.app/api/`. Redeploy after changing it: Vite reads it at build time.
