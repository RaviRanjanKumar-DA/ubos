-- Security alerts (toolkit 16): each browser / app gets a random device id in a long-lived cookie; sessions keep its
-- hash, so a sign-in from a browser the person never used before can be told apart and reported to them.
ALTER TABLE "Session" ADD COLUMN "deviceHash" TEXT;
CREATE INDEX "Session_deviceHash_idx" ON "Session"("deviceHash");
