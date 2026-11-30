-- Where each site is, for the network map.
-- Added as nullable first so existing rows can be filled in before the columns become required.
ALTER TABLE "site" ADD COLUMN "city" TEXT,
ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION;

-- The seed sites get their real location, so a development database works without reseeding.
UPDATE "site" SET "city" = 'Hamburg', "latitude" = 53.5511, "longitude" = 9.9937 WHERE "id" = 'HAM';
UPDATE "site" SET "city" = 'London', "latitude" = 51.5072, "longitude" = -0.1276 WHERE "id" = 'LON';
UPDATE "site" SET "city" = 'Kyiv', "latitude" = 50.4501, "longitude" = 30.5234 WHERE "id" = 'KYI';

-- Any other site (a leftover from tests, say) has no known location: its name stands in for the
-- city, and it sits at 0, 0 until someone corrects it.
UPDATE "site" SET "city" = "name" WHERE "city" IS NULL;
UPDATE "site" SET "latitude" = 0, "longitude" = 0 WHERE "latitude" IS NULL;

ALTER TABLE "site" ALTER COLUMN "city" SET NOT NULL,
ALTER COLUMN "latitude" SET NOT NULL,
ALTER COLUMN "longitude" SET NOT NULL;
