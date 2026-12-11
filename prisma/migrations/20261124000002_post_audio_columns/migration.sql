-- Post audio columns (#22, text-to-audio).
--
-- Additive only: every column is IF NOT EXISTS, so a database that already has
-- them is untouched, and a Post row that predates the feature keeps the same
-- values it had (`audioStatus` defaults to 'none').

ALTER TABLE "posts"."Post"
    ADD COLUMN IF NOT EXISTS "audioUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "audioStatus" TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS "audioProvider" TEXT,
    ADD COLUMN IF NOT EXISTS "audioGeneratedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "audioDurationMs" INTEGER,
    ADD COLUMN IF NOT EXISTS "audioError" TEXT;
