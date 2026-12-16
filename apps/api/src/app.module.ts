import { HrController, HrReminders } from './modules/hr/hr.controller';
import { AttendanceController } from './modules/hr/attendance.controller';
import { AccessController, AccessReminders } from './modules/packages/access';
import { GalleryController, PublicGalleryController } from './modules/packages/gallery';
import { ExpensesController } from './modules/finance/expenses.controller';
import { CollectionsController, CollectionsReminders } from './modules/finance/collections';
import { PaymentLinksController, RazorpayWebhooks } from './modules/finance/payment-links';
import { InvoicesController } from './modules/finance/invoices.controller';
import { ChatbotController, PublicChatController, ScheduledMessagesController } from './modules/chatbot/chatbot.controller';
import { ChatbotService } from './modules/chatbot/chatbot.service';
import { LeadRulesController } from './modules/lead-rules.controller';
import { BookingLinksController, PublicBookingController } from './modules/connected/booking.controller';
import { ConnectCallbackController, ConnectedController, TrackingController } from './modules/connected/connected.controller';
import { MailService } from './modules/connected/mail.service';
import { CalendarService } from './modules/connected/calendar.service';
import { CustomService } from './modules/custom/custom.service';
import { LanguageController } from './modules/language.controller';
import { PartnersController } from './modules/partners/partners.controller';
import { PartnerPortalController } from './modules/partners/partner-portal.controller';
import { PublicTrackingController, WebsiteTrackingController } from './modules/marketing/visitors.controller';
import { CurrencyController } from './modules/finance/currency.controller';
import { PublicHelpController } from './modules/support/help-centre.controller';
import { CustomObjectsController, CustomRecordsController, RelatedRecordsController } from './modules/custom/custom.controller';
import { CalendarSyncController } from './modules/connected/calendar.controller';
import { Controller, Get, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { DbService } from './common/db.service';
import { TenantMiddleware } from './common/tenant.middleware';
import { TenantAuthGuard } from './common/auth.guard';
import { ErrorFilter } from './common/errors';
import { AuthController } from './modules/auth.controller';
import { WorkspacesController } from './modules/workspaces.controller';
import { LeadsController } from './modules/leads.controller';
import { IntegrationsController } from './modules/integrations.controller';
import { AuditController } from './modules/audit.controller';
import { DashboardController } from './modules/dashboard.controller';
import { PlatformController, PlatformGuard } from './platform/platform.controller';
import { SecurityController } from './modules/security.controller';
import { OAuthController } from './auth/oauth.controller';
import { SessionService } from './auth/sessions';
import { TenantLoginService } from './auth/login.service';
import { Mailer } from './auth/mailer';
import { SignupController, PlatformBillingController, PlatformRazorpayWebhook } from './platform/signup.controller';
import { OwnerPanelController, OwnerProfileController } from './platform/owner.controller';
import { BillingLifecycle } from './platform/billing-lifecycle';
import { UsersController } from './modules/users.controller';
import { RolesController } from './modules/roles.controller';
import { OrgController } from './modules/org.controller';
import { WorkspaceSettingsController } from './modules/workspace-settings.controller';
import { CustomersController } from './modules/customers.controller';
import { LeadWorkController } from './modules/lead-work.controller';
import { LeadImportController } from './modules/lead-import.controller';
import { SetupGuideController } from './modules/setup-guide.controller';
import { AnalyticsController } from './modules/analytics/analytics.controller';
import { ReportsController } from './modules/analytics/reports.controller';
import { BulkToolsController } from './modules/bulk-tools.controller';
import { PrivacyController } from './modules/privacy.controller';
import { AccountingController } from './modules/finance/accounting/accounting.controller';
import { AccountingService } from './modules/finance/accounting/accounting.service';
import { AutomationsController, ReportScheduleRunner } from './modules/automation/automations.controller';
import { LabelsScriptsController } from './modules/labels-scripts.controller';
import { ViewsTasksController } from './modules/views-tasks.controller';
import { ListsController } from './modules/lists.controller';
import { IvrController, IvrRoutingController } from './modules/calling/ivr.controller';
import { AiController } from './modules/ai/ai.controller';
import { AiAgentsController } from './modules/ai/agents.controller';
import { AgentRunner } from './modules/ai/agent-runner';
import { VoiceDialer, VoiceResultController } from './modules/ai/voice-agent';
import { AiService } from './modules/ai/ai.service';
import { SocialInboxService } from './modules/whatsapp/social.service';
import { RoiController } from './modules/analytics/roi.controller';
import { EmailCampaignsController } from './modules/marketing/campaigns.controller';
import { CampaignTrackingController } from './modules/marketing/tracking.controller';
import { LandingPagesController, PublicLandingController } from './modules/marketing/landing.controller';
import { EventReminders, EventsController, PublicEventsController } from './modules/events/events.controller';
import { FieldController } from './modules/field/field.controller';
import { VideosController, VideoStreamController } from './modules/events/videos.controller';
import { CampaignSender } from './modules/marketing/campaign-sender';
import { ContractsController } from './modules/contracts/contracts.controller';
import { SigningController } from './modules/contracts/signing.controller';
import { ForecastController } from './modules/analytics/forecast.controller';
import { JourneysController } from './modules/analytics/journeys.controller';
import { SandboxController, SandboxSweeper } from './modules/sandbox.controller';
import { AppsController } from './modules/marketplace/apps.controller';
import { AppBuilderController } from './modules/marketplace/builder.controller';
import { AppReviewController } from './modules/marketplace/review.controller';
import { GridController } from './modules/grid.controller';
import { ChatController } from './modules/chat/chat.controller';
import { PortalController } from './modules/portal/portal.controller';
import { PortalAdminController } from './modules/portal/portal-admin.controller';
import { NotificationsSettingsController } from './modules/notifications-settings.controller';
import { SchedulerService } from './modules/scheduler.service';
import { DataToolsController } from './modules/data-tools.controller';
import { CustomActionsController } from './modules/custom-actions.controller';
import { BillingController } from './modules/billing.controller';
import { SalesController } from './modules/sales.controller';
import { ProcessController } from './modules/process.controller';
import { DealsController } from './modules/deals.controller';
import { DeveloperController } from './modules/developer.controller';
import { HooksController, PublicApiController, PublicFormsController } from './modules/public.controller';
import { IntakeService, WebhookDispatcher } from './modules/integration-runtime';
import { ChatAppsController, MyChatLinksController, PublicChatCommandController } from './modules/chat-apps/chat-apps.controller';
import { ChatDispatcher } from './modules/chat-apps/chat-dispatcher';
import { OAuthConsentController, McpOAuthController } from './modules/mcp/oauth.controller';
import { McpController } from './modules/mcp/mcp.controller';
import { AiConnectionsController } from './modules/mcp/ai-connections.controller';
import { ExtensionController, ExtensionSettingsController } from './modules/mcp/extension.controller';
import { OrdersController } from './modules/orders/orders.controller';
import { InventoryController } from './modules/orders/inventory.controller';
import { ProjectsController } from './modules/projects/projects.controller';
import { MyPayslipsController, PayrollController } from './modules/hr/payroll.controller';
import { IncentivesController } from './modules/sales/incentives.controller';
import { ComplianceController, MyComplianceController } from './modules/compliance/compliance.controller';
import { SecurityCentreController } from './modules/compliance/security-centre.controller';
import { appVersion } from './common/self-host';
import { SelfHostController, SelfHostReleaseController, UpdateChecker } from './platform/selfhost.controller';
import { KeysController } from './platform/keys.controller';
import { CallsController } from './modules/calling/calls.controller';
import { TicketsController } from './modules/support/tickets.controller';
import { KbController } from './modules/support/kb.controller';
import { CampaignsController } from './modules/calling/campaigns.controller';
import { DialerController, DialerEventsController, DialerService } from './modules/calling/dialer';
import { MobileController } from './modules/calling/mobile.controller';
import { MobileCrmController } from './modules/calling/mobile-crm';
import { CallingService } from './modules/calling/calling.service';
import { WhatsAppController } from './modules/whatsapp/whatsapp.controller';
import { WhatsAppService } from './modules/whatsapp/whatsapp.service';
import { MessagingController, UnsubscribeController } from './modules/messaging/messaging.controller';
import { MessagingService } from './modules/messaging/messaging.service';
import { AutomationController } from './modules/automation/automation.controller';
import { FlowsController } from './modules/automation/flows.controller';
import { AutomationService } from './modules/automation/automation.service';

@Controller('health')
class HealthController {
  constructor(private db: DbService) {}
  @Get()
  async health() {
    await this.db.app.$queryRaw`SELECT 1`;
    return { status: 'ok', version: appVersion(), time: new Date().toISOString() };
  }
}

@Module({
  imports: [JwtModule.register({})],
  controllers: [
    HrController,
    AttendanceController,
    FlowsController,
    ReportsController,
    BulkToolsController,
    PrivacyController,
    AccountingController,
    AutomationsController,
    SignupController,
    PlatformBillingController,
    OwnerPanelController,
    OwnerProfileController,
    PlatformRazorpayWebhook,
    AccessController,
    GalleryController,
    PublicGalleryController,
    ExpensesController,
    CollectionsController,
    PaymentLinksController,
    InvoicesController,
    ChatbotController, PublicChatController, ScheduledMessagesController,
    LeadRulesController,
    BookingLinksController, PublicBookingController, ConnectedController, ConnectCallbackController, TrackingController,
    HealthController, AuthController, WorkspacesController, LeadsController,
    IntegrationsController, AuditController, DashboardController, PlatformController,
    SecurityController, OAuthController, UsersController, RolesController, OrgController,
    WorkspaceSettingsController, CustomersController, LeadImportController, SetupGuideController, AnalyticsController, LabelsScriptsController, ViewsTasksController, ListsController, IvrController, IvrRoutingController, AiController, AiAgentsController, VoiceResultController, RoiController, EmailCampaignsController, CampaignTrackingController, LandingPagesController, PublicLandingController, EventsController, PublicEventsController, FieldController, VideosController, VideoStreamController, ContractsController, SigningController, ForecastController, JourneysController, SandboxController, AppsController, AppBuilderController, AppReviewController, GridController, ChatController, CalendarSyncController, CustomObjectsController, CustomRecordsController, RelatedRecordsController, LanguageController, PartnersController, PartnerPortalController, WebsiteTrackingController, PublicTrackingController, CurrencyController, PublicHelpController, ChatAppsController, MyChatLinksController, PublicChatCommandController, McpOAuthController, OAuthConsentController, McpController, AiConnectionsController, ExtensionController, ExtensionSettingsController, OrdersController, InventoryController, ProjectsController, PayrollController, MyPayslipsController, IncentivesController, ComplianceController, MyComplianceController, SecurityCentreController, KeysController, SelfHostController, SelfHostReleaseController, PortalController, PortalAdminController, NotificationsSettingsController, DataToolsController, LeadWorkController,
    CustomActionsController, BillingController, SalesController, ProcessController, DealsController, DeveloperController, HooksController, PublicFormsController, PublicApiController, CallsController, CampaignsController, DialerController, DialerEventsController, TicketsController, KbController, MobileController, MobileCrmController, WhatsAppController, MessagingController, UnsubscribeController, AutomationController,
  ],
  providers: [AiService, CampaignSender, SocialInboxService, 
    DbService,
    SessionService,
    TenantLoginService,
    Mailer,
    SandboxSweeper,
    AgentRunner,
    VoiceDialer,
    DialerService,
    UpdateChecker,
    BillingLifecycle,
    ReportScheduleRunner,
    AccountingService,
    SchedulerService,
    IntakeService,
    WebhookDispatcher,
    ChatDispatcher,
    CallingService,
    WhatsAppService,
    MessagingService,
    MailService,
    CalendarService,
    CustomService,
    ChatbotService,
    RazorpayWebhooks,
    CollectionsReminders,
    AccessReminders,
    EventReminders,
    HrReminders,
    AutomationService,
    PlatformGuard,
    { provide: APP_GUARD, useClass: TenantAuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes('api/v1/*path');
  }
}
