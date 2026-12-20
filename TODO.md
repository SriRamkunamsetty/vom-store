# VOM Store delivery checklist

Status reflects the current local development project. Payment is deferred.

## Completed

- [x] Responsive storefront with original graphics, animations, dark and light themes.
- [x] Expandable search with live product suggestions, category filters, sorting and collection pages.
- [x] Product details, image galleries, size selection, wishlist and cart stored in the browser.
- [x] Local Node server with catalog search and server-calculated cart estimates.
- [x] Local catalog editor for product names, descriptions, images, categories, collections, prices and stock.
- [x] Local offer end dates and per-order discounted quantity limits.
- [x] Local order records, stock deduction and order status changes.
- [x] Live catalog updates across open local tabs using server-sent events.
- [x] Supabase read-only catalog adapter, awaiting a project connection.
- [x] Automated catalog tests and isolated local integration checks.

## Remaining for production

### Accounts and administration

- [ ] Connect real customer and administrator authentication.
- [ ] Implement administrator authorization and protected management workflows.
- [ ] Add account recovery, verification, session handling and account management.
- [ ] Replace the local editor with a production administration interface.

### Supabase and data

- [ ] Create or identify the Vault of Men Supabase project and connect it.
- [ ] Design and apply the production data model for products, images, categories, customers, orders and order items.
- [ ] Complete database access controls and review them before launch.
- [ ] Move catalog edits, inventory, orders and status changes to persistent Supabase storage.
- [ ] Store product images in persistent object storage.
- [ ] Connect live database updates and verify changes across independent clients.
- [ ] Verify the live project with test records and confirm data survives restarts.

### Commerce

- [ ] Persist customer carts, wishlists and addresses across devices.
- [ ] Add order delivery details, order history and fulfillment tracking.
- [ ] Make order creation and inventory reservation atomic under concurrent purchases.
- [ ] Define cancellation, returns, restocking and offer rules.
- [ ] Integrate payments when requested.

### Quality and operations

- [ ] Add automated end-to-end tests for customer and administrator journeys.
- [ ] Test concurrent orders, inventory limits, failed requests and recovery.
- [ ] Verify mobile layouts, keyboard navigation and accessibility.
- [ ] Set up deployment environments, automated builds and release checks.
- [ ] Add monitoring, backups, restore testing and operational documentation.
- [ ] Complete a production readiness review before opening the store to customers.

## Known limitations

The local editor has no real administrator login. Orders and catalog edits currently use local JSON files. Browser carts and wishlists are device-local. The login screens are visual placeholders. Supabase writes and live project verification are incomplete. This project is not ready for public production use.
