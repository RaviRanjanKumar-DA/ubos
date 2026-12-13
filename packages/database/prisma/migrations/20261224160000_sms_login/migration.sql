-- Sign in with a one-time code sent by SMS (phone app and web): the organization picks the DLT template that carries
-- the code. "sms_code" is a sign-in method that is off until an admin switches it on.
ALTER TABLE "OrganizationSetting" ADD COLUMN "loginSmsTemplateId" TEXT;
