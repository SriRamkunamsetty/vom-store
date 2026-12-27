# VOM Store

Vault of Men real-time e-commerce storefront powered by Firebase Firestore and Google Sign-In.

## Setup & Run

- `npm run dev` or `npm start` starts the server on `http://0.0.0.0:3000`.
- `npm test` runs catalog/quote and Firestore security rules tests.
- `npm run build` bundles all static storefront and Firebase modules into `dist/`.

## Firebase Configuration

- Provisioned project ID: `gen-lang-client-0331574723`
- Config file: `firebase-applet-config.json` (contains `firestoreDatabaseId`).
- Security rules: `firestore.rules` (audited with `@firebase/eslint-plugin-security-rules` and deployed).
- Schema blueprint: `firebase-blueprint.json`.

## Features Saved Live in Firebase

- **Catalog** (`categories`, `products`, `config/store`): real-time `onSnapshot` updates across all open tabs.
- **Customer Accounts** (`users/{uid}`, `cart`, `wishlist`, `addresses`, `preferences`): Google Sign-In synced live across devices.
- **Orders** (`orders/{orderId}`): atomic `writeBatch` order creation + product stock decrement + cart clear, live status tracking (`Placed -> Packed -> Shipped -> Delivered`), customer cancel for `Placed`/`Packed`.
- **Contact Messages** (`messages/{id}`): customer inquiries saved to Firestore and managed by admins.
- **Admin Console (`/editor`)**: Google-authenticated admin dashboard (`mohansriramkunamsetty@gmail.com`) with one-click catalog seeding, product/category CRUD, live order fulfillment, contact messages, store settings, and append-only audit log (`audit/{id}`).
