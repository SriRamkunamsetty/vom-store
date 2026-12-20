# VOM Store

Vault of Men ecommerce storefront and local development backend.

**Status** — Development foundation. See the [delivery checklist](TODO.md) for completed work, remaining production requirements and known limitations.

Run `npm start` from this directory, then open http://127.0.0.1:8766. Run `npm test` for catalog and quote tests. Node 20 or newer is required.

The app preserves the original visual design and embedded product images. It includes live product search, catalog filters, browser-local wishlist and cart, and customer/admin login screens. The server exposes product search and cart estimates.

## Supabase catalog

The app uses the bundled catalog by default. To read an existing Supabase products table, set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the server environment before starting. The table must contain columns matching catalog.json: id, n, cat, coll, p, m, tag, c, a, img (array of embedded image keys), and stock. IDs must be consecutive starting at 1 for compatibility with the original storefront. Catalog updates are checked every 30 seconds in the browser.

## Local development editor

Open http://127.0.0.1:8766/editor in local catalog mode. The editor supports categories, product descriptions, images, prices, stock, offer quantity limits and end dates, product removal, and order status changes. Local orders and catalog changes are saved to JSON files. Open storefront tabs receive catalog updates through server-sent events. An expired offer returns to MRP. A positive offer limit caps discounted units per order.

## Current scope

The editor and orders are local development features without admin authentication. Login screens are presentation only. Customer accounts, admin access controls, cross-device carts and Supabase-backed writes are not connected. Payment is intentionally excluded. The editor is disabled when a remote catalog is configured. The app is not ready for a public production launch.

No Vault of Men Supabase project was connected or verified. The available connected projects had different names. Local integration tests covered product edits, order persistence, stock updates, status changes and removal.
