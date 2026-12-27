---
name: delivery-catalog-pim-gst
description: Catalog/PIM system of the Delivery App — 5-level hierarchy (MasterGroup → SellingType → Category → ProductFamily/cut-types → ProductTemplate), species profiles, bulk template generation, the GST config in app-settings.json (per-selling-type rates, category overrides, CGST/SGST 50/50 split), and the admin PIM CRUD routes. Use when working on admin.pim.routes.js, seeding catalogs (seed_full_catalog.js), editing GST rates, or debugging template/category hierarchy.
license: MIT
metadata:
  category: delivery-app
  domain: commerce
---

# Catalog / PIM / GST Configuration

## Hierarchy (commerce_schema domain)

```
MasterGroup (Vegetarian | Non-Vegetarian)
└── SellingType (Veg Fresh=3, Veg Dishes=5, Fresh=13, Dishes=14, Live=16)
    └── Group → Category (unique (name, sellingTypeId))
        ├── SpeciesProfile (storage/shelf/GST/HSN defaults)
        └── ProductFamily (cut types: Curry Cuts, Boneless & Mince, ...)
            └── ProductTemplate (APPROVED status; shop products instantiate it)
```

- Non-Veg **Fresh** has cut types (species × family matrix); Dishes/Live go
  straight Species → Template (no cuts).
- Category uniqueness is `(name, sellingTypeId)` — freshwater/saltwater split
  works because stIds differ.
- Known data quirk: Pigeon (stId=13) has prefixed cut-name duplicates from a
  unique-constraint collision; products under them can't migrate without FK
  changes.

## Backend (`lib/backend/api/admin.pim.routes.js`)

Router gate: `authenticateToken` + `authorize('view')` + `requireMinHierarchy(50)`
(H2 fix — was view-only-gated). Mutations also `authorize('catalog.edit')`.

Full CRUD on master-groups, selling-types, categories (+ soft-delete guards
when children exist), species-profiles, product-families, major-ingredients;
templates create/update-full/delete/bulk-generate (`POST /templates/bulk-generate`
= species × cut matrix, GST/HSN copied from species profile);
`GET /category-tree` for the browser UI; dashboard counts all entity types.

## GST config lives in `app-settings.json` → `shop` namespace

| Key | Shape |
|-----|-------|
| `gstRates` | `"Vegetarian:Veg Fresh":0`, `"Vegetarian:Veg Dishes":5`, `"Non-Vegetarian:Fresh":0`, `"Non-Vegetarian:Live":0`, `"Non-Vegetarian:Dishes":5` |
| `gstRateOverrides` | `"Non-Vegetarian:Dishes:Reptiles":0`, `"...:Amphibians":0`, `"Vegetarian:Veg Fresh:Oils & Extracts":5` |
| Fee GST | all fees 18% (CGST 9 / SGST 9) |

- Lookup precedence: category override → selling-type base rate. Flutter mirror:
  `GstConfigService.lookupRate/getGstRateSync`.
- `PUT /gst-config` (`authorize('config.edit')`) writes via
  `admin-app-config.service`; config version auto-increments so clients re-fetch.

## Seeds

- `seed_full_catalog.js` — full enterprise hierarchy (~44 groups, 324 species,
  189 families, ~1480 templates); idempotent; also migrates veg groups wrongly
  seeded under Non-Veg selling types.
- Image seeds: `scripts/seed_template_images.js`, `seed_catalog_images_runner.js`.

## Gotchas

1. Selling-type **names** are disambiguated ("Fresh" alone means Non-Veg since
   the Phase-3 rename) — home-screen filters map Vegetarian → "Veg Fresh"/
   "Veg Dishes".
2. Template Detail section must be listed in BOTH `SECTION_RENDERERS` AND every
   role's `sections` array in admin.js or navigation shows "no permission".
3. GST money math always uses the paise-split invariant — see
   delivery-penny-split-gst skill before touching any computeGst path.
