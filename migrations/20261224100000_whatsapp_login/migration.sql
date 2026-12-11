-- Sign in with a WhatsApp code (sent with the organization's own WhatsApp Business number and an approved authentication template).
-- AlterTable
ALTER TABLE "OrganizationSetting" ADD COLUMN     "whatsappOtpLanguage" TEXT NOT NULL DEFAULT 'en',
ADD COLUMN     "whatsappOtpTemplate" TEXT NOT NULL DEFAULT 'ubos_login_code';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mobileChangedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "LoginCode" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'email';

