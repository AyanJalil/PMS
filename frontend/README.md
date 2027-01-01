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
(doctor portal), **vendor** (supplier portal: the orders sent to them). "staff" below means admin or pharmacist.

| Role | Path | Screen |
| --- | --- | --- |
| both | `/signin` | Login, redirects by role |
| admin | `/` | Dashboard (pharmacists start at the POS): daily sales, sales list, stock summary, low stock, expired / near expiry, 7-day chart |
| staff | `/medicines`, `/medicines/:id` | Inventory: add/edit/search, prices, receive stock (batch + expiry), batches, price history, stock movements |
| staff | `/patients`, `/patients/:id` | Patients: create/search, patient-wise history |
| staff | `/sales/new` | Keyboard point of sale: medicine search, quantities, doctor (F4), patient (F8), pay (F10) by cash, card, Easypaisa, JazzCash or bank transfer (C / K / E / J / B, with an optional Txn no.), print, customer return against an invoice (F6), start a morning / evening shift before selling, cash drawer balance, cash in / out and close the shift with a count and printable record (F9) |
| staff | `/shifts` | Shift Closings: every shift with opening, sales, refunds, cash in / out, expected, counted and short / over; open one to print its record |
| admin | `/sales` | All sales / invoices by date range, doctor and payment method; cost, sale, profit and margin cards |
| admin | `/medicine-sales` | Medicine Sales: one row per medicine sold in a period (today, this month, last month, 3 months, custom) with company, quantity, original cost, sale, profit and margin; company filter and search |
| admin | `/purchase-requests` | Two tabs kept apart: **Vendor orders** (doctors list to make one, then the orders with vendor, bill, status and payment; "Payment pending" filter) and **Doctor requests** (made by doctors) |
| admin | `/purchase-requests/new` | New vendor order by hand: search the inventory (↑ ↓ Enter) or add a new medicine (name, company, formula, strength, form), quantities, vendor, note; sent straight to the vendor |
| admin | `/purchase-requests/doctor/:doctorId` | One doctor's sales by period (last month, 3 months, custom): one row per medicine with quantity sold; tick and create a purchase request |
| admin | `/users` | User management: add doctors / pharmacists / admins, edit role, enable/disable, set new password |
| admin | `/settings/bill` | Bill Settings: shop name, address, phone, extra line, closing lines and batch numbers on the printed bill, with a live preview |
| staff | `/invoice/:id` | Invoice view + print (`?print=1` prints at once) |
| doctor | `/catalogue` | Available medicines, search by name / company / formula |
| doctor | `/orders` | My Orders: medicines the pharmacy sold on their prescriptions (no patient names) |
| doctor | `/purchase-requests` | Their own purchase requests and status; new ones are made from My Orders |
| vendor | `/vendor-orders`, `/vendor-orders/:id` | Orders sent to this vendor (new / to dispatch / dispatched / received), printable sheet; Accept order, then Dispatch & send bill (a price for each medicine, starting at the last price paid, total shown); sees whether the bill is paid |
| admin, doctor | `/purchase-requests/:id` | Request sheet by company (sold, to buy; with the bill: price, amount, total), history. Vendor order: admin sends it to a vendor, and once dispatched marks it received in a dialog (bill prices become the purchase cost, a new sale price is required for each medicine whose cost changed (others editable), stock on the shelf optional, **Bill paid** checkbox: empty leaves the payment pending, then "Mark bill paid" later). Doctor request: Approve, then Mark as received, or cancel |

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
| POST | `medicines/:id/receive` | staff | `{ batchNo, expiryDate, quantity, unit?, purchaseCost?, note? }` (`unit: box`: quantity in boxes, cost per box) |
| GET | `medicines/:id/movements` | staff | Stock ledger; sale rows carry `refId` / `refNo` (invoice) |
| GET / POST | `patients?search=` / `patients` | both | Duplicate name+phone or ID → 409 |
| PUT | `patients/:id` | staff | |
| GET | `patients/:id/history` | staff | `{ patient, sales }` |
| GET | `sales?date=&from=&to=&search=` | staff | |
| GET | `sales/:id` | staff | |
| POST | `sales` | staff | `{ patientId?, doctorId?, items[{ medicineId, quantity }], clientRequestId }` |
| POST | `sales/:id/returns` | staff | `{ items[{ medicineId, quantity }], reason?, clientRequestId }` → the updated invoice |
| GET | `sales/by-medicine?from=&to=&search=&company=` | staff | See `MedicineSalesReport` type |
| GET | `sales/next-number` | staff | `{ invoiceNo }`: preview for the sale screen |
| GET | `drawer`, `drawer/history` | staff | See `DrawerSession` type; null when closed |
| POST | `drawer/open`, `drawer/moves`, `drawer/close` | staff | `{ shift, openingCash }`, `{ type, amount, note, clientRequestId }`, `{ countedCash, note }` |
| GET | `settings/receipt` | staff | See `ReceiptSettings` type |
| PUT | `settings/receipt` | admin | `{ name, address, phone, licence, footer, footerNote, showBatch }` |
| GET | `doctor-records?from=&to=&doctorId=` | admin, doctor | Doctor: own, without patients / amounts |
| GET | `users/doctors` | staff | Active doctors |
| GET | `purchase-requests/doctors` | admin | See `DoctorRequestSummary` type |
| GET | `purchase-requests?doctorId=&source=&payment=&status=&search=` | admin, doctor, vendor | Doctor: own only (no bill); vendor: sent to them |
| GET | `purchase-requests/:id` | admin, doctor, vendor | Doctor: own only; vendor: sent to them, as `VendorOrder` (403) |
| POST | `purchase-requests` | admin, doctor | `{ doctorId, from, to, items[{ medicineId, soldQty, quantity }], note, clientRequestId }` |
| PUT | `purchase-requests/:id/status` | admin, vendor | Vendor order: pending → ordered (vendorId) → accepted (vendor) → dispatched (vendor, `bill`) → received (`paid`, `prices`, `updateStock`); doctor request: pending → approved → received; or cancelled |
| PUT | `purchase-requests/:id/payment` | admin | `{ paid: true }` for a received vendor order left unpaid |
| POST | `purchase-requests/:id/stock` | admin | `{ stock }` adds an order received before receiving added stock, once |
| GET | `dashboard/summary?from=&to=` | staff | Period filter (Today, Last week, Last month, 3 months, Range); see `DashboardSummary` type |
| GET | `users?search=&role=` | admin | Accounts without passwords |
| POST | `users` | admin | `{ name, email, role, password }` |
| PUT | `users/:id` | admin | `{ name, email, role, isActive }`; not own role / own account |
| PUT | `users/:id/password` | admin | `{ password }` (min 6) |

### Rules the backend must keep

- Only `POST sales` reduces stock, inside one transaction with the sale, invoice and stock movements.
  Boxes: a medicine with "Units per box" (and optionally a box sale price) can be sold, returned, ordered and received by the box; stock stays in units. On the POS a box line has a Box and a Unit field ("2b*pan" adds 2 boxes, "/" types boxes); the bill prints "2 bx" plus the loose units. Vendor orders and doctor requests pick Unit or Box per line; the vendor bills per box, and receiving turns boxes into units at box price / units per box, with a box sale price field.
  Receiving a vendor order puts every bill line into the stock: a batch per line (quantity, batch no. defaulting to the order number, expiry date) at the bill price. A doctor's request does not change stock; that delivery is entered with "Receive stock".
- Stock is deducted first-expiry-first-out from non-expired batches only; expired stock is never sold.
- Reject any line asking for more than the available quantity (409).
- Each sale line stores `unitPrice` at the time of sale; later price edits never change old invoices.
- A repeated `clientRequestId` returns the record the first call created, so double submits are harmless.
- Sales, returns and cash moves need an open shift, started by that pharmacist (an admin may work in any).
  Only one shift is open at a time; the next one starts after it is closed.
- Doctors cannot touch inventory, sales or invoices (403); they may create a purchase request only in their own name, and only the admin changes its status, and their
  record never contains patient details.

## Deploy on Vercel

Vercel → New Project → this repo, Root Directory `frontend`, Framework "Vite" (build `npm run build`,
output `dist`). Environment variable `VITE_API_URL` = the backend's address with `/api/`, e.g.
`https://pms-backend.vercel.app/api/`. Redeploy after changing it: Vite reads it at build time.
