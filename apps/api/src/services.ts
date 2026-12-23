import type { Container } from './http/container';
import { JwtService } from './auth/jwt';
import { TenantLoginService } from './auth/login.service';
import { Mailer } from './auth/mailer';
import { SessionService } from './auth/sessions';
import { DbService } from './common/db.service';
import { SecurityAlerts } from './common/security-alerts';
import { AgentRunner } from './modules/ai/agent-runner';
import { AiService } from './modules/ai/ai.service';
import { VoiceDialer } from './modules/ai/voice-agent';
import { AutomationService } from './modules/automation/automation.service';
import { ReportScheduleRunner } from './modules/automation/automations.controller';
import { CallingService } from './modules/calling/calling.service';
import { DialerService } from './modules/calling/dialer';
import { PushSender } from './modules/calling/push';
import { ChatDispatcher } from './modules/chat-apps/chat-dispatcher';
import { ChatbotService } from './modules/chatbot/chatbot.service';
import { CalendarService } from './modules/connected/calendar.service';
import { MailService } from './modules/connected/mail.service';
import { CustomService } from './modules/custom/custom.service';
import { EventReminders } from './modules/events/events.controller';
import { AccountingService } from './modules/finance/accounting/accounting.service';
import { CollectionsReminders } from './modules/finance/collections';
import { RazorpayWebhooks } from './modules/finance/payment-links';
import { HrReminders } from './modules/hr/hr.controller';
import { IntakeService, WebhookDispatcher } from './modules/integration-runtime';
import { CampaignSender } from './modules/marketing/campaign-sender';
import { MessagingService } from './modules/messaging/messaging.service';
import { AccessReminders } from './modules/packages/access';
import { SandboxSweeper } from './modules/sandbox.controller';
import { SchedulerService } from './modules/scheduler.service';
import { SocialInboxService } from './modules/whatsapp/social.service';
import { WhatsAppService } from './modules/whatsapp/whatsapp.service';
import { BillingLifecycle } from './platform/billing-lifecycle';
import { PlatformGuard } from './platform/platform.controller';
import { UpdateChecker } from './platform/selfhost.controller';

/**
 * Every shared service and what it needs. All of them are created at start-up (background runners start their
 * timers then); route handlers get them by class.
 */
export function registerServices(c: Container): void {
  c.provide(JwtService, () => new JwtService());
  c.provide(DbService, () => new DbService());
  c.provide(SessionService, (get) => new SessionService(get(JwtService)));
  c.provide(TenantLoginService, (get) => new TenantLoginService(get(SessionService), get(JwtService)));
  c.provide(Mailer, (get) => new Mailer(get(DbService)));
  c.provide(IntakeService, (get) => new IntakeService(get(DbService)));
  c.provide(WebhookDispatcher, (get) => new WebhookDispatcher(get(DbService)));
  c.provide(SandboxSweeper, (get) => new SandboxSweeper(get(DbService)));
  c.provide(SchedulerService, (get) => new SchedulerService(get(DbService), get(Mailer), get(IntakeService), get(CallingService), get(MailService), get(ChatbotService), get(CollectionsReminders), get(AccessReminders), get(EventReminders), get(HrReminders), get(BillingLifecycle), get(ReportScheduleRunner), get(AccountingService), get(CalendarService)));
  c.provide(BillingLifecycle, (get) => new BillingLifecycle(get(DbService), get(Mailer)));
  c.provide(PlatformGuard, (get) => new PlatformGuard(get(SessionService), get(DbService)));
  c.provide(UpdateChecker, () => new UpdateChecker());
  c.provide(SecurityAlerts, (get) => new SecurityAlerts(get(DbService), get(Mailer)));
  c.provide(AgentRunner, (get) => new AgentRunner(get(DbService), get(AiService)));
  c.provide(AiService, (get) => new AiService(get(DbService)));
  c.provide(VoiceDialer, (get) => new VoiceDialer(get(DbService)));
  c.provide(AutomationService, (get) => new AutomationService(get(DbService), get(MessagingService), get(WhatsAppService)));
  c.provide(ReportScheduleRunner, (get) => new ReportScheduleRunner(get(DbService), get(Mailer)));
  c.provide(PushSender, (get) => new PushSender(get(DbService)));
  c.provide(CallingService, (get) => new CallingService(get(DbService)));
  c.provide(DialerService, (get) => new DialerService(get(DbService)));
  c.provide(ChatDispatcher, (get) => new ChatDispatcher(get(DbService)));
  c.provide(ChatbotService, (get) => new ChatbotService(get(DbService), get(WhatsAppService), get(MessagingService)));
  c.provide(CalendarService, (get) => new CalendarService(get(DbService)));
  c.provide(MailService, (get) => new MailService(get(DbService)));
  c.provide(CustomService, (get) => new CustomService(get(DbService)));
  c.provide(EventReminders, (get) => new EventReminders(get(DbService), get(Mailer)));
  c.provide(CollectionsReminders, (get) => new CollectionsReminders(get(DbService), get(Mailer)));
  c.provide(RazorpayWebhooks, (get) => new RazorpayWebhooks(get(DbService), get(Mailer)));
  c.provide(HrReminders, (get) => new HrReminders(get(DbService)));
  c.provide(CampaignSender, (get) => new CampaignSender(get(DbService), get(Mailer)));
  c.provide(MessagingService, (get) => new MessagingService(get(DbService), get(Mailer)));
  c.provide(AccessReminders, (get) => new AccessReminders(get(DbService), get(Mailer)));
  c.provide(SocialInboxService, (get) => new SocialInboxService(get(DbService)));
  c.provide(WhatsAppService, (get) => new WhatsAppService(get(DbService)));
  c.provide(AccountingService, (get) => new AccountingService(get(DbService)));
}
