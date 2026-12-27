# Security Specification — VOM Storefront Firestore Rules

## 1. Data Invariants
- All unmentioned paths are denied by default (`match /{document=**} { allow read, write: if false; }`).
- Document IDs on single-document reads/writes must satisfy `^[a-zA-Z0-9_\-]+$` and length <= 128.
- Public reads are restricted solely to catalog (`categories`, `products`, `config/store`) and the read-only health check (`test/connection`).
- PII (`users/{userId}`, `users/{userId}/addresses/*`, `orders/*`, `messages/*`) is strictly isolated to the owning verified user or verified admin.
- Admin privilege (`isAdmin()`) requires `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped owner email (`mohansriramkunamsetty@gmail.com`) or existence of `/admins/{request.auth.uid}`. Never trusts client claims or user-editable role fields.
- Every write enforces strict schema validation (`isValid[Entity]`), `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, bounded string/array sizes, and server timestamps (`request.time`).
- `products/{productId}` stock decrements by non-admin users are permitted only when atomically paired with a newly created order owned by `request.auth.uid` (`lastOrderId` verified via `existsAfter` / `getAfter` and `!exists`).
- `orders/{orderId}` terminal states (`Delivered`, `Cancelled`) are locked against non-admin mutations; customers may only transition `Placed`/`Packed` -> `Cancelled`.
- `audit/{auditId}` is append-only for admins (no update or delete).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Spoof**: Token has `email: "mohansriramkunamsetty@gmail.com"` with `email_verified: false` attempting `POST /products/99` -> MUST DENY.
2. **Self-Assigned Admin Role**: Customer writing `/admins/{uid}` with their own UID -> MUST DENY.
3. **Shadow Field Injection on User Profile**: Creating `/users/{uid}` with extra field `isAdmin: true` -> MUST DENY (`hasOnly`).
4. **Cross-User PII Read**: Customer A reading `/users/{customerB}/addresses/a1` -> MUST DENY.
5. **Cross-User Order Scrape**: Customer A calling `list` on `/orders` without `where('userId','==',uid)` -> MUST DENY (`resource.data.userId == request.auth.uid`).
6. **Order Identity Spoofing**: Customer A creating `/orders/VOM-1` with `userId: "customerB"` -> MUST DENY.
7. **Order Status Jump**: Customer A updating `/orders/VOM-1` status from `Placed` to `Delivered` -> MUST DENY.
8. **Terminal State Tampering**: Customer A updating `/orders/VOM-1` after status is `Delivered` or `Cancelled` -> MUST DENY.
9. **Arbitrary Stock Sabotage**: Customer A updating `/products/1` setting `stock: 0` without creating a matching order in the same batch -> MUST DENY (`existsAfter` + `!exists`).
10. **Price Tampering on Product**: Customer A updating `/products/1` changing `p: 1` -> MUST DENY (`affectedKeys().hasOnly(['stock','lastOrderId','updatedAt'])`).
11. **Oversized ID Poisoning**: Creating `/orders/<200-char-id>` or `/users/{uid}/addresses/bad$id` -> MUST DENY (`isValidId`).
12. **Client Timestamp Forgery**: Creating `/messages/m1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> MUST DENY.
