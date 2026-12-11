-- Sign in with a one-time code sent to the user's mobile by WhatsApp or SMS (phone app and web). The organization picks
-- which approved template carries the code; "phone_code" joins the sign-in methods (new organizations get it on).
ALTER TABLE "OrganizationSetting" ADD COLUMN "loginWhatsappTemplateId" TEXT;
ALTER TABLE "OrganizationSetting" ADD COLUMN "loginSmsTemplateId" TEXT;
ALTER TABLE "OrganizationSetting" ALTER COLUMN "loginMethods" SET DEFAULT ARRAY['password', 'google', 'microsoft', 'email_code', 'phone_code']::TEXT[];
