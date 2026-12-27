ALTER TABLE "product" ADD COLUMN "slug" varchar(128);--> statement-breakpoint
ALTER TABLE "product_brand" ADD COLUMN "slug" varchar(128);--> statement-breakpoint
ALTER TABLE "product_category" ADD COLUMN "slug" varchar(128);--> statement-breakpoint
UPDATE "product" SET "slug" = 'product-' || replace("id"::text, '-', '') WHERE "slug" IS NULL;--> statement-breakpoint
UPDATE "product_brand" SET "slug" = 'brand-' || replace("id"::text, '-', '') WHERE "slug" IS NULL;--> statement-breakpoint
UPDATE "product_category" SET "slug" = 'category-' || replace("id"::text, '-', '') WHERE "slug" IS NULL;--> statement-breakpoint
ALTER TABLE "product" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "product_brand" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "product_category" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "product_brand" ADD CONSTRAINT "product_brand_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "product_category" ADD CONSTRAINT "product_category_slug_unique" UNIQUE("slug");
