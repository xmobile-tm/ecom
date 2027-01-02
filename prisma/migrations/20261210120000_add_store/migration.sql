CREATE TABLE "Store" (
    "id" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "address" JSONB NOT NULL,
    "phone" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Store_deletedAt_idx" ON "Store"("deletedAt");

CREATE INDEX "Store_isActive_sortOrder_idx" ON "Store"("isActive", "sortOrder");

INSERT INTO "Store" ("id", "name", "address", "sortOrder", "updatedAt") VALUES (
    '00000000-0000-4000-8000-000000000001',
    '{"ru": "Xmobile Туркменабат", "en": "Xmobile Turkmenabat", "tk": "Xmobile Türkmenabat", "tr": "Xmobile Türkmenabat", "ch": "Xmobile Türkmenabat"}',
    '{"ru": "Лебапский велаят, город Туркменабат, 3-й микрорайон, проспект С.А. Ниязова, магазин «Xmobile».", "en": "Lebap province, Turkmenabat city, 3rd quarter microdistrict, S.A. Niyazov Avenue, \"Xmobile\" store.", "tk": "Lebap welaýaty, Türkmenabat şäheri, 3-nji kwartal mikroraýony, S.A. Niýazow şaýoly, \"Xmobile\" dükany.", "tr": "Lebap vilayeti, Türkmenabat şehri, 3. mikrorayon, S.A. Niyazov Caddesi, \"Xmobile\" mağazası.", "ch": "Lebap welaýaty, Türkmenabat şäheri, 3-nji mikraýon, S.A.Niýazow şaýoly, \"Xmobile\" magazini."}',
    0,
    CURRENT_TIMESTAMP
);
