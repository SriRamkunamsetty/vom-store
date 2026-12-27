# VOM — Vault Of Men

Real-time men’s fashion e-commerce storefront and admin console powered by **Firebase Firestore**, **Firebase Authentication**, and **Vercel** (zero-dependency Node.js ESM runtime).

---

## Table of Contents

1. [Overview & Features](#overview--features)
2. [Tech Stack & Architecture](#tech-stack--architecture)
3. [Project Structure](#project-structure)
4. [Firebase Configuration & Required Console Steps](#firebase-configuration--required-console-steps)
5. [Customer & Admin Roles](#customer--admin-roles)
6. [Firestore Data Model & Security Rules](#firestore-data-model--security-rules)
7. [Local Development & Testing](#local-development--testing)
8. [Deploying to Vercel](#deploying-to-vercel)
9. [Troubleshooting](#troubleshooting)

---

## Overview & Features

### Storefront (`/#home`, `/#shop`, `/#product-{id}`, `/#cart`, `/#checkout`, `/#account`, `/#contact`)
- **Liquid-glass responsive UI** with automatic & manual light/dark theme toggle.
- **Real-time catalog** synced via Firestore `onSnapshot` (`categories`, `products`, `config/store`) with 35 bundled products and 8 categories as read-only fallback until seeded.
- **Product detail page** with multi-image gallery, fullscreen preview, size selector (`S`–`5XL`), size guide modal, stock badge, related products, and a **Back button + clickable breadcrumb** that returns to your previous view (or `#shop`).
- **Live search, category chips, collection filters, price slider, and sorting** (Popular, Price low/high, Biggest discount).
- **Persistent cart & wishlist**: guests use local state; once signed in, items merge into Firestore and sync live across tabs and devices.
- **Atomic checkout (`/#checkout`)**: pre-fills from your default saved address, applies store coupons (e.g. `VOM10`), computes shipping and COD fee dynamically, creates the order, **atomically decrements product stock**, and clears the cart in a single Firestore batch. *(Demo payment flow — no real money is charged.)*
- **Contact form (`/#contact`)**: saves customer inquiries directly to Firestore `/messages` for admin review.

### Separate Customer & Admin Login (`/#account`)
- **Customer Login**:
  - **Email & Password registration** (`Create account`) with optional phone number and automatic verification email.
  - **Email & Password sign-in** and **Forgot password** reset email.
  - **Continue with Google** popup sign-in.
  - Always displays **`Customer`** on the storefront dashboard — even if an admin signs in via Customer Login — with personal tabs for Overview, My Orders (with live status stepper, Reorder, and Cancel for `Placed`/`Packed`), Liked Products, My Cart, Saved Addresses, Subscription Preferences, and Profile Settings.
- **Admin Login** (`/#account` → **Admin Login** tab, or `/editor`):
  - Restricted strictly to verified admin accounts (`mohansriramkunamsetty@gmail.com` or UIDs listed in `/admins/{uid}`).
  - Non-admin accounts are denied access to admin data and shown their Customer account instead.

### Admin Console (Inline Admin View + Full `/editor` Dashboard)
- **Live KPIs**: Customers, Total Orders, Pending Orders, Revenue, Products, Low Stock count, and Unread Messages.
- **Overview**: Low-stock alerts (with 1-click `+10` restock), recent orders, new customers, and unread messages.
- **All Customers**: Searchable directory of every registered user with role badge (`Admin` / `Customer`), order count, total spend, **expandable customer details** (saved addresses, notification preferences, and full order history), **Make / Remove Admin** toggle, and **CSV export**.
- **Live Orders**: Search by ID/customer/email/phone, status filter chips (`Placed`, `Packed`, `Shipped`, `Delivered`, `Cancelled`), full line-item breakdown, live status dropdown, and **CSV export**.
- **Products**: Add/edit/remove products, auto-compressed image upload (PNG/JPEG/WebP stored under Firestore limits), search, stock filters (`All`, `Low stock`, `Out of stock`), and inline **`+5` / `+10` quick restock** buttons.
- **Categories**: Add/remove categories with live product counts.
- **Messages**: Filter (`All`, `Unread`, `Read`), mark read, and delete inquiries.
- **Store Settings**: Edit coupon code & percentage, free shipping minimum, shipping fee, COD fee, low-stock threshold, and one-click catalog sync.
- **Audit Log**: Append-only history of admin actions.

---

## Tech Stack & Architecture

- **Frontend**: Vanilla HTML/CSS/ES Modules (`public/index.html`, `public/editor.html`) + Firebase JS Modular SDK **v13.5.1** via CDN ESM (`firebase-app.js`, `firebase-auth.js`, `firebase-firestore.js`).
- **Backend / Dev Server**: Zero-runtime-dependency Node.js ESM server (`server.mjs`) serving static assets and read-only catalog endpoints (`/api/products`, `/api/categories`, `/api/quote`).
- **Database & Auth**: Firebase Firestore (Enterprise Edition, explicit `firestoreDatabaseId`) + Firebase Authentication (Google + Email/Password).
- **Build & Hosting**: `build.mjs` outputs static bundle to `dist/` for Vercel (`vercel.json`).
- **Testing & Linting**: `node:test` (`catalog.test.mjs`, `firestore.rules.test.ts`) + ESLint (`@firebase/eslint-plugin-security-rules`) auditing `firestore.rules`.

---

## Project Structure

```text
/
├── public/
│   ├── index.html             # Storefront SPA (liquid-glass UI, product pages, cart, routes)
│   ├── editor.html            # Full Admin Console (/editor)
│   ├── firebase-store.js      # Firebase v13.5.1 init, Auth helpers, Firestore CRUD & listeners
│   └── storefront-firebase.js # Wires Customer/Admin login, checkout & live sync to storefront
├── api/
│   ├── products.mjs           # Read-only catalog products endpoint
│   ├── categories.mjs         # Read-only categories endpoint
│   └── events.mjs             # Lightweight 204 endpoint
├── server.mjs                 # Node.js static + read-only API server (port 3000)
├── build.mjs                  # Copies storefront, admin, config & JSON into dist/
├── vercel.json                # Vercel build & output directory config (dist/)
├── catalog.json               # 35 bundled initial products
├── categories.json            # 8 bundled initial categories
├── catalog.mjs                # Pure search & quote helpers
├── catalog.test.mjs           # Unit tests for search & quote math
├── firebase-applet-config.json # Firebase web config + firestoreDatabaseId
├── firebase-blueprint.json    # Firestore entity schema blueprint
├── firestore.rules            # Hardened Zero-Trust Firestore security rules
├── firestore.rules.test.ts    # Security rules structure & invariant tests
├── eslint.config.js           # ESLint config for @firebase/eslint-plugin-security-rules
└── package.json               # Scripts & devDependencies
```

---

## Firebase Configuration & Required Console Steps

- **Project ID**: `gen-lang-client-0331574723`
- **Firestore Database ID**: `ai-studio-vomstore-e5bf2626-89d2-4fce-b472-b3fb8bbe2f4f`
- **Config file**: `firebase-applet-config.json` (loaded at runtime by `public/firebase-store.js` and explicitly passed into `getFirestore(app, firebaseConfig.firestoreDatabaseId)`).

### 1. Enable Sign-In Providers (Required for Email Login & Google Login)
Open [Firebase Console](https://console.firebase.google.com/project/gen-lang-client-0331574723/authentication/providers):
1. **Google**: Ensure **Google** is **Enabled**, with a support email selected, and saved.
2. **Email/Password**: Click **Email/Password** → toggle **Enable** → click **Save**.
   *(Until enabled, email registration and login show `auth/operation-not-allowed`.)*

### 2. Authorize Your Domains (Required for Vercel & Custom Domains)
Open [Firebase Console → Authentication → Settings → Authorized domains](https://console.firebase.google.com/project/gen-lang-client-0331574723/authentication/settings):
1. Click **Add domain**.
2. Paste your deployed hostname **without** `https://` or any path, e.g.:
   - `your-project.vercel.app`
   - Any custom domain (e.g. `shop.yourdomain.com`)
   - Note: `localhost` is authorized by default. Vercel preview URLs have unique hostnames, so add the specific preview domain if testing auth on a preview URL.
3. Click **Add**. *(Until added, Google sign-in throws `Firebase: Error (auth/unauthorized-domain)`.)*

### 3. Seed the Initial Catalog (One-Time Admin Step)
1. Open `/editor` (or `/#account` → **Admin Login**).
2. Sign in with Google using the primary admin email (`mohansriramkunamsetty@gmail.com`).
3. Click **Seed Catalog to Firebase** once to write the 35 products, 8 categories, and default store settings into Firestore.

---

## Customer & Admin Roles

| Role | How Assigned | Access |
| --- | --- | --- |
| **Customer** | Default for every new Email/Password or Google sign-in | Public catalog; own profile, cart, wishlist, addresses, preferences, and orders (create + cancel `Placed`/`Packed`). Cannot view other users, other orders, messages, or audit logs. |
| **Admin** | Verified `mohansriramkunamsetty@gmail.com` **or** UID document in `/admins/{uid}` (granted from `/editor` → **Customers** → **Make Admin**) | Everything a customer can do, plus full read/write access to catalog, categories, store config, all users & addresses, all orders (status updates & delete), contact messages, admin role management, and append-only audit log. |

> **Note:** Admin privileges **always** require a verified email (`request.auth.token.email_verified == true`) in `firestore.rules`. New Email/Password customers can shop immediately using their own account, and receive an email verification banner to verify their address.

---

## Firestore Data Model & Security Rules

All collections are defined in `firebase-blueprint.json` and protected by `firestore.rules` (default-deny safety net):

- `categories/{categoryId}` — public read, admin write.
- `products/{productId}` — public read, admin CRUD, signed-in customers may only decrement `stock` atomically inside a batch creating their own new `orders/{orderId}`.
- `config/store` — public get, admin write.
- `admins/{uid}` — admin role markers (verified self-get, admin list/create/delete).
- `users/{uid}` — private profile (owner/admin read & update, admin list).
  - `cart/{itemKey}` — owner only.
  - `wishlist/{productId}` — owner only.
  - `addresses/{addressId}` — owner write, owner/admin read.
  - `preferences/settings` — owner write, owner/admin read.
- `orders/{orderId}` — owner/admin read, owner create (`status == 'Placed'`), owner cancel-only (`Placed`/`Packed` → `Cancelled`), admin status update/delete.
- `messages/{messageId}` — public create (`status == 'new'`), admin read/update/delete.
- `audit/{auditId}` — append-only admin log (no update or delete).

Always review and harden `firestore.rules` before launching to a broad public audience.

---

## Local Development & Testing

**Prerequisites:** Node.js `>= 20`

```bash
# Install dev tooling (ESLint + Firestore rules plugin)
npm install

# Run the server locally on http://localhost:3000
npm run dev

# Build static output into dist/
npm run build

# Run unit tests (catalog search, quote math & security rules checks)
npx tsx --test catalog.test.mjs firestore.rules.test.ts

# Lint Firestore security rules
npx eslint firestore.rules
```

---

## Deploying to Vercel

`vercel.json` is preconfigured:
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Framework Preset**: `Other` (`null`)

Steps:
1. Push your latest changes to GitHub and deploy in Vercel.
2. Confirm `dist/` contains `index.html`, `editor.html`, `firebase-store.js`, `storefront-firebase.js`, `firebase-applet-config.json`, `catalog.json`, and `categories.json` (handled automatically by `build.mjs`).
3. Add your Vercel domain to **Firebase Console → Authentication → Settings → Authorized domains** (see [Step 2 above](#2-authorize-your-domains-required-for-vercel--custom-domains)).
4. Enable **Email/Password** in **Firebase Console → Authentication → Sign-in method** (see [Step 1 above](#1-enable-sign-in-providers-required-for-email-login--google-login)).
5. Sign in to `/editor` as admin and click **Seed Catalog to Firebase** once if your Firestore catalog is empty.

---

## Troubleshooting

| Error | Cause | Fix |
| --- | --- | --- |
| `Firebase: Error (auth/unauthorized-domain)` | Deployed hostname (e.g. Vercel) is missing from Firebase Auth allowlist | Firebase Console → **Authentication → Settings → Authorized domains → Add domain** (paste hostname without `https://`). |
| `Email/Password sign-in is not enabled yet` (`auth/operation-not-allowed`) | Email/Password provider is disabled in Firebase Auth | Firebase Console → **Authentication → Sign-in method → Email/Password → Enable → Save**. |
| `INTERNAL ASSERTION FAILED: Pending promise was never set` | Known popup race condition in older Firebase Auth (`11.4.0`) | Fixed by upgrading to Firebase JS SDK **13.5.1** and preventing duplicate popup clicks. Hard-refresh the browser if cached. |
| `Catalog has not been synced to Firebase yet` at checkout | Firestore `products` collection is empty | Sign in to `/editor` as admin and click **Seed Catalog to Firebase**. |
| `Permission denied` in `/editor` | Signed in with a non-admin or unverified email account | Sign out and sign in with a verified admin account (`mohansriramkunamsetty@gmail.com` or one granted via `/admins/{uid}`). |
| `Quota exceeded` | Daily Firestore free-tier limit reached | Free daily limits reset at midnight Pacific. Avoid unnecessary polling or open idle tabs. |
