/**
 * scripts/run_migrations_and_seed.ts
 * Idempotent SQL migration and staging seed runner for `infra/`.
 * Applies schema.sql, 003_merchant_integrations.sql, migrations/004..013, and seed.sql,
 * recording checksums in `schema_migrations`.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sql } from "@ace/shared/clients";

interface StepResult {
  file: string;
  status: "applied" | "skipped_optional" | "error";
  error?: string;
}

async function main() {
  const root = process.cwd();
  const infraDir = path.join(root, "infra");
  const migrationsDir = path.join(infraDir, "migrations");

  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  const migrationFiles = fs.existsSync(migrationsDir)
    ? fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => path.join(migrationsDir, f))
    : [];

  const orderedFiles = [
    path.join(infraDir, "schema.sql"),
    path.join(infraDir, "003_merchant_integrations.sql"),
    ...migrationFiles,
    path.join(infraDir, "seed.sql"),
  ].filter((p) => fs.existsSync(p));

  const results: StepResult[] = [];

  for (const filePath of orderedFiles) {
    const rel = path.relative(root, filePath).replace(/\\/g, "/");
    const content = fs.readFileSync(filePath, "utf8");
    const checksum = crypto.createHash("sha256").update(content).digest("hex");

    try {
      await sql.unsafe(content);
      await sql`
        INSERT INTO schema_migrations (filename, checksum, applied_at)
        VALUES (${rel}, ${checksum}, NOW())
        ON CONFLICT (filename) DO UPDATE SET checksum = ${checksum}, applied_at = NOW()
      `;
      results.push({ file: rel, status: "applied" });
      console.log(`✅ APPLIED: ${rel}`);
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (rel.includes("seed.sql")) {
        // Handle schema-adapted Neon DB where `products.description` is jsonb & PK is `id` (no unique constraint on (sku, merchant_id))
        const prodCols = await sql<{ column_name: string; data_type: string }[]>`
          SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'products'
        `;
        const descType = prodCols.find((c) => c.column_name === "description")?.data_type;
        const hasTenantId = prodCols.some((c) => c.column_name === "tenant_id");
        if (descType === "jsonb" || /does not exist|jsonb|constraint matching the ON CONFLICT/i.test(msg)) {
          await seedNormalizedStagingData(hasTenantId, descType === "jsonb");
          await sql`
            INSERT INTO schema_migrations (filename, checksum, applied_at)
            VALUES (${rel}, ${checksum}, NOW())
            ON CONFLICT (filename) DO UPDATE SET checksum = ${checksum}, applied_at = NOW()
          `;
          results.push({ file: rel, status: "applied" });
          console.log(`✅ APPLIED (schema-adapted): ${rel}`);
          continue;
        }
      }
      // Optional extension (e.g., pgvector on 007_visual_search.sql if extension unavailable)
      if (rel.includes("007_visual_search") && /extension "vector"|type "vector"/i.test(msg)) {
        results.push({ file: rel, status: "skipped_optional", error: msg });
        console.log(`⚠️  SKIPPED OPTIONAL (pgvector unavailable): ${rel}`);
      } else {
        results.push({ file: rel, status: "error", error: msg });
        console.error(`❌ ERROR in ${rel}: ${msg}`);
      }
    }
  }

  const tables = await sql<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' ORDER BY table_name
  `;
  const demoMerchant = await sql<{ id: string; name: string }[]>`
    SELECT id, name FROM merchants WHERE id = '11111111-1111-1111-1111-111111111111'::uuid LIMIT 1
  `;

  console.log("\nSUMMARY:");
  console.log("  Total SQL files processed:", results.length);
  console.log("  Applied:", results.filter((r) => r.status === "applied").length);
  console.log("  Skipped optional:", results.filter((r) => r.status === "skipped_optional").length);
  console.log("  Errors:", results.filter((r) => r.status === "error").length);
  console.log("  Total public tables:", tables.length);
  console.log("  Seeded demo merchant:", demoMerchant[0] || null);

  const errors = results.filter((r) => r.status === "error");
  process.exit(errors.length > 0 ? 1 : 0);
}

async function seedNormalizedStagingData(hasTenantId: boolean, descIsJsonb: boolean) {
  const demoMerchantId = "11111111-1111-1111-1111-111111111111";
  await sql`
    INSERT INTO merchants (
      id, name, phone_number_id, tone_guide, business_policies, delivery_info, dialect,
      whatsapp_catalog_id, default_discount_pct
    ) VALUES (
      ${demoMerchantId}::uuid,
      'Amaka Fashion House',
      '109876543210987',
      'Warm, relationship-first Lagos market trader. Friendly, never pushy. Calls regulars by name, sprinkles light Pidgin.',
      'Minimum order ₦5,000. No returns on sale items; exchanges within 3 days on full-price items with tags intact.',
      'Delivery: Lagos Mainland ₦2,000 (same/next day), Lagos Island ₦3,500 (1–2 days), nationwide via GIG Logistics ₦4,500+. Pickup free at Yaba shop.',
      'pidgin',
      '1234567890',
      0
    )
    ON CONFLICT (id) DO NOTHING
  `;

  await sql`
    INSERT INTO merchant_pricing_rules (
      merchant_id, base_price, absolute_floor,
      max_discount_by_tier, max_bundle_value_add_by_tier, future_credit_cap_by_tier
    ) VALUES (
      ${demoMerchantId}::uuid,
      0,
      10000,
      ${sql.json({ new: 0.05, returning: 0.15, loyal: 0.22, vip: 0.30 })},
      ${sql.json({ new: 0, returning: 0.10, loyal: 0.20, vip: 0.30 })},
      ${sql.json({ new: 0, returning: 1000, loyal: 2500, vip: 5000 })}
    )
    ON CONFLICT (merchant_id) DO NOTHING
  `;

  const seedProducts = [
    {
      sku: "ANK-BLU-001",
      name: "Blue Ankara Gown",
      stock: 3,
      price: 28500,
      description: "Floor-length blue Ankara gown in 100% cotton wax. Handmade by our Yaba tailors.",
      category: "Ankara",
      tags: ["wedding-guest", "ankara", "blue", "floor-length", "handmade"],
      attributes: { sizes: ["S", "M", "L", "XL"], color: "royal blue", material: "100% cotton wax" },
      imageUrl: "https://cdn.example.com/ace/products/ank-blu-001.jpg",
    },
    {
      sku: "ANK-RED-002",
      name: "Red Ankara Two-Piece",
      stock: 24,
      price: 32000,
      description: "Two-piece red Ankara set: cropped peplum top + wrap maxi skirt.",
      category: "Ankara",
      tags: ["aso-ebi", "two-piece", "red", "owambe", "peplum"],
      attributes: { sizes: ["S", "M", "L", "XL", "XXL"], color: "red", material: "cotton wax", pieces: 2 },
      imageUrl: "https://cdn.example.com/ace/products/ank-red-002.jpg",
    },
    {
      sku: "HWR-GLD-010",
      name: "Gold Gele Head Wrap",
      stock: 40,
      price: 6500,
      description: "Stiff metallic gold gele, 2 yards. Pairs with most Ankara and lace.",
      category: "Accessories",
      tags: ["gele", "gold", "headwrap", "accessory", "aso-ebi"],
      attributes: { length_yards: 2, color: "gold", material: "metallic jacquard" },
      imageUrl: "https://cdn.example.com/ace/products/hwr-gld-010.jpg",
    },
    {
      sku: "SHO-BLK-021",
      name: "Black Beaded Heels",
      stock: 12,
      price: 18000,
      description: "Hand-beaded black block heels, 3-inch. Comfortable for all-day owambe.",
      category: "Footwear",
      tags: ["heels", "black", "beaded", "block-heel", "comfortable"],
      attributes: { sizes: ["37", "38", "39", "40", "41", "42"], heel_inches: 3, color: "black" },
      imageUrl: "https://cdn.example.com/ace/products/sho-blk-021.jpg",
    },
  ];

  for (const p of seedProducts) {
    const existing = await sql<{ id: string }[]>`
      SELECT id FROM products WHERE merchant_id = ${demoMerchantId}::uuid AND sku = ${p.sku} LIMIT 1
    `;
    if (existing.length === 0) {
      const descVal = descIsJsonb ? sql.json({ summary: p.description }) : p.description;
      if (hasTenantId) {
        await sql`
          INSERT INTO products (
            sku, merchant_id, tenant_id, name, stock, quantity, price, description, category, tags, attributes, image_url
          ) VALUES (
            ${p.sku}, ${demoMerchantId}::uuid, ${demoMerchantId}::uuid, ${p.name}, ${p.stock}, ${p.stock}, ${p.price},
            ${descVal}, ${p.category}, ${sql.json(p.tags)}, ${sql.json(p.attributes)}, ${p.imageUrl}
          )
        `;
      } else {
        await sql`
          INSERT INTO products (
            sku, merchant_id, name, stock, price, description, category, tags, attributes, image_url
          ) VALUES (
            ${p.sku}, ${demoMerchantId}::uuid, ${p.name}, ${p.stock}, ${p.price},
            ${descVal}, ${p.category}, ${sql.json(p.tags)}, ${sql.json(p.attributes)}, ${p.imageUrl}
          )
        `;
      }
    }
  }

  await sql`
    INSERT INTO customer_merchant_links (customer_id, merchant_id)
    VALUES ('2348012345678', ${demoMerchantId}::uuid)
    ON CONFLICT (customer_id, merchant_id) DO NOTHING
  `;
}

main().catch((err) => {
  console.error("Migration runner fatal error:", err);
  process.exit(1);
});
