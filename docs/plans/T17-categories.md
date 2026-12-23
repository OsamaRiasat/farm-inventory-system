# T17 — Admin creates item categories

Developer, 23 Dec 2026: "add a functionality for an admin to create a new category, probably in the settings or somewhere".

- **Where:** Setup → Items, tab **Categories** (`/admin/setup/items?show=categories`): name box + Add category (Enter adds,
  focus stays for the next one), and every category with its number of items.
- **Data:** table `ItemCategory(name)`, unique ignoring case. `Item.category` stays text. The list = this table + categories
  already on items, so nothing is copied and a category typed on an item still works.
- **API:** `GET /api/categories` (everyone), `POST /api/categories` (Admin). Blank → "Required", same name in any case →
  "This name is already used". Audit action `add_category`.
- **Offered in:** the item form and the farms' Request a new item. Filters list only categories that have items.
- **Not included:** renaming or deleting a category.
- Migration `20261223000001_item_category` adds one empty table; run `prisma migrate deploy` on Neon **before** pushing.

Tests: `e2e/categories.spec.ts` (2).
