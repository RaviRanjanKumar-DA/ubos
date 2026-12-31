import type { ControllerRoutes } from './http/router';
import { OAuthRoutes } from './auth/oauth.controller';
import { AiAgentsRoutes } from './modules/ai/agents.controller';
import { AiRoutes } from './modules/ai/ai.controller';
import { AiCallingPublicRoutes, AiCallingRoutes } from './modules/ai-calling/ai-calling.controller';
import { VoiceResultRoutes } from './modules/ai/voice-agent';
import { AnalyticsRoutes } from './modules/analytics/analytics.controller';
import { ForecastRoutes } from './modules/analytics/forecast.controller';
import { JourneysRoutes } from './modules/analytics/journeys.controller';
import { ReportsRoutes } from './modules/analytics/reports.controller';
import { RoiRoutes } from './modules/analytics/roi.controller';
import { AuditRoutes } from './modules/audit.controller';
import { AuthRoutes } from './modules/auth.controller';
import { AutomationRoutes } from './modules/automation/automation.controller';
import { AutomationsRoutes } from './modules/automation/automations.controller';
import { FlowsRoutes } from './modules/automation/flows.controller';
import { BillingRoutes } from './modules/billing.controller';
import { BulkToolsRoutes } from './modules/bulk-tools.controller';
import { CallsRoutes } from './modules/calling/calls.controller';
import { CampaignsRoutes } from './modules/calling/campaigns.controller';
import { DialerEventsRoutes, DialerRoutes } from './modules/calling/dialer';
import { IvrRoutes, IvrRoutingRoutes } from './modules/calling/ivr.controller';
import { MobileCrmRoutes } from './modules/calling/mobile-crm';
import { MobileWebRoutes } from './modules/calling/mobile-web';
import { MobileRoutes } from './modules/calling/mobile.controller';
import { ChatAppsRoutes, MyChatLinksRoutes, PublicChatCommandRoutes } from './modules/chat-apps/chat-apps.controller';
import { ChatRoutes } from './modules/chat/chat.controller';
import { ChatbotRoutes, PublicChatRoutes, ScheduledMessagesRoutes } from './modules/chatbot/chatbot.controller';
import { ComplianceRoutes, MyComplianceRoutes } from './modules/compliance/compliance.controller';
import { SecurityCentreRoutes } from './modules/compliance/security-centre.controller';
import { BookingLinksRoutes, PublicBookingRoutes } from './modules/connected/booking.controller';
import { CalendarSyncRoutes } from './modules/connected/calendar.controller';
import { ConnectCallbackRoutes, ConnectedRoutes, TrackingRoutes } from './modules/connected/connected.controller';
import { ContractsRoutes } from './modules/contracts/contracts.controller';
import { SigningRoutes } from './modules/contracts/signing.controller';
import { CustomActionsRoutes } from './modules/custom-actions.controller';
import { CustomObjectsRoutes, CustomRecordsRoutes, RelatedRecordsRoutes } from './modules/custom/custom.controller';
import { CustomersRoutes } from './modules/customers.controller';
import { DashboardRoutes } from './modules/dashboard.controller';
import { DataToolsRoutes } from './modules/data-tools.controller';
import { DealsRoutes } from './modules/deals.controller';
import { DeveloperRoutes } from './modules/developer.controller';
import { CertificatesRoutes, PublicCertificatesRoutes } from './modules/certificates/certificates.controller';
import { BatchesRoutes } from './modules/batches/batches.controller';
import { MembershipsRoutes, PublicMembershipsRoutes } from './modules/memberships/memberships.controller';
import { CheckoutPagesRoutes, PublicCheckoutPagesRoutes } from './modules/checkout/checkout.controller';
import { EventsRoutes, PublicEventsRoutes } from './modules/events/events.controller';
import { RecordingsRoutes } from './modules/recordings/recordings.controller';
import { CoursesRoutes } from './modules/courses/courses.controller';
import { AssessmentsRoutes } from './modules/assessments/assessments.controller';
import { VideoStreamRoutes, VideosRoutes } from './modules/events/videos.controller';
import { FieldRoutes } from './modules/field/field.controller';
import { AccountingRoutes } from './modules/finance/accounting/accounting.controller';
import { CollectionsRoutes } from './modules/finance/collections';
import { CurrencyRoutes } from './modules/finance/currency.controller';
import { ExpensesRoutes } from './modules/finance/expenses.controller';
import { CreditNotesRoutes } from './modules/finance/credit-notes.controller';
import { LoyaltyRoutes } from './modules/finance/loyalty.controller';
import { InvoicesRoutes } from './modules/finance/invoices.controller';
import { DirectBillsRoutes } from './modules/finance/direct-bills.controller';
import { SuppliersRoutes } from './modules/purchases/suppliers.controller';
import { PurchaseOrdersRoutes } from './modules/purchases/purchase-orders.controller';
import { EInvoicesRoutes } from './modules/tax-docs/e-invoices.controller';
import { EwayBillsRoutes } from './modules/tax-docs/eway-bills.controller';
import { GstReturnsRoutes } from './modules/finance/gst-returns.controller';
import { OwnAppRoutes, PortalAppRoutes } from './modules/own-app/own-app.controller';
import { BankRoutes } from './modules/books/bank.controller';
import { BooksRoutes } from './modules/books/books.controller';
import { PurchaseBillsRoutes } from './modules/purchases/purchase-bills.controller';
import { PaymentLinksRoutes } from './modules/finance/payment-links';
import { GridRoutes } from './modules/grid.controller';
import { AttendanceRoutes } from './modules/hr/attendance.controller';
import { HrRoutes } from './modules/hr/hr.controller';
import { MyPayslipsRoutes, PayrollRoutes } from './modules/hr/payroll.controller';
import { IntegrationsRoutes } from './modules/integrations.controller';
import { LabelsScriptsRoutes } from './modules/labels-scripts.controller';
import { LanguageRoutes } from './modules/language.controller';
import { LeadImportRoutes } from './modules/lead-import.controller';
import { LeadRulesRoutes } from './modules/lead-rules.controller';
import { LeadWorkRoutes } from './modules/lead-work.controller';
import { LeadsRoutes } from './modules/leads.controller';
import { ListsRoutes } from './modules/lists.controller';
import { EmailCampaignsRoutes } from './modules/marketing/campaigns.controller';
import { LandingPagesRoutes, PublicLandingRoutes } from './modules/marketing/landing.controller';
import { CampaignTrackingRoutes } from './modules/marketing/tracking.controller';
import { PublicTrackingRoutes, WebsiteTrackingRoutes } from './modules/marketing/visitors.controller';
import { AppsRoutes } from './modules/marketplace/apps.controller';
import { AppBuilderRoutes } from './modules/marketplace/builder.controller';
import { FileRoutes } from './modules/files/files.controller';
import { StoreRoutes, PublicStoreRoutes } from './modules/store/store.controller';
import { PosRoutes } from './modules/pos/pos.controller';
import { CommunityRoutes } from './modules/community/community.controller';
import { PortalCommunityRoutes } from './modules/community/portal-community.controller';
import { MyTrainingRoutes, TrainingRoutes } from './modules/training/training.controller';
import { FileLinkRoutes, PublicFileRoutes } from './modules/files/links.controller';
import { InterviewRoutes } from './modules/recruitment/interviews.controller';
import { OfferRoutes } from './modules/recruitment/offers.controller';
import { PublicJobRoutes, PublicOfferRoutes } from './modules/recruitment/public-jobs.controller';
import { RecruitRoutes } from './modules/recruitment/recruit.controller';
import { AppReviewRoutes } from './modules/marketplace/review.controller';
import { AiConnectionsRoutes } from './modules/mcp/ai-connections.controller';
import { ExtensionRoutes, ExtensionSettingsRoutes } from './modules/mcp/extension.controller';
import { McpRoutes } from './modules/mcp/mcp.controller';
import { McpOAuthRoutes, OAuthConsentRoutes } from './modules/mcp/oauth.controller';
import { MessagingRoutes, UnsubscribeRoutes } from './modules/messaging/messaging.controller';
import { NotificationsSettingsRoutes } from './modules/notifications-settings.controller';
import { ShipmentsRoutes } from './modules/orders/shipments.controller';
import { CatalogueFeedRoutes } from './modules/whatsapp-shop/catalogue-feed';
import { PublicReviewRoutes, ReviewsRoutes } from './modules/reviews/reviews.controller';
import { SocialPhotoRoutes, SocialRoutes } from './modules/social/social.controller';
import { BulkMessagesRoutes } from './modules/bulk-messages/bulk-messages.controller';
import { WhatsAppCrmRoutes } from './modules/whatsapp-crm/crm.controller';
import { WhatsAppTemplatesRoutes } from './modules/whatsapp-crm/templates.controller';
import { WhatsAppShopRoutes } from './modules/whatsapp-shop/shop.controller';
import { LotsRoutes } from './modules/orders/lots.controller';
import { InventoryRoutes } from './modules/orders/inventory.controller';
import { OrdersRoutes } from './modules/orders/orders.controller';
import { OrgRoutes } from './modules/org.controller';
import { AccessRoutes } from './modules/packages/access';
import { GalleryRoutes, PublicGalleryRoutes } from './modules/packages/gallery';
import { PartnerPortalRoutes } from './modules/partners/partner-portal.controller';
import { AffiliatesRoutes, PublicAffiliateRoutes } from './modules/partners/affiliates.controller';
import { PartnersRoutes } from './modules/partners/partners.controller';
import { PortalAdminRoutes } from './modules/portal/portal-admin.controller';
import { PortalRoutes } from './modules/portal/portal.controller';
import { PrivacyRoutes } from './modules/privacy.controller';
import { ProcessRoutes } from './modules/process.controller';
import { ProjectsRoutes } from './modules/projects/projects.controller';
import { HooksRoutes, PublicApiRoutes, PublicFormsRoutes } from './modules/public.controller';
import { RolesRoutes } from './modules/roles.controller';
import { SalesRoutes } from './modules/sales.controller';
import { IncentivesRoutes } from './modules/sales/incentives.controller';
import { SandboxRoutes } from './modules/sandbox.controller';
import { SecurityRoutes } from './modules/security.controller';
import { PublicSiteRoutes, WebsiteRoutes } from './modules/website/website.controller';
import { PlatformUsageRoutes } from './platform/usage.controller';
import { PlatformSiteDomainsRoutes } from './platform/site-domains.controller';
import { BusinessRoutes } from './modules/business/business.controller';
import { ServicesRoutes } from './modules/business/services.controller';
import { SetupPartnerRoutes } from './modules/business/setup-partner.controller';
import { SetupPartnersAdminRoutes } from './platform/setup-partners.controller';
import { BrandKitRoutes } from './modules/brand/brand-kit.controller';
import { ReadySetupRoutes } from './modules/ready-setup.controller';
import { SetupGuideRoutes } from './modules/setup-guide.controller';
import { PublicHelpRoutes } from './modules/support/help-centre.controller';
import { KbRoutes } from './modules/support/kb.controller';
import { SupportCallsRoutes } from './modules/support/support-calls.controller';
import { TicketsRoutes } from './modules/support/tickets.controller';
import { PublicSurveyRoutes } from './modules/surveys/public-survey.controller';
import { SurveysRoutes } from './modules/surveys/surveys.controller';
import { UsersRoutes } from './modules/users.controller';
import { ViewsTasksRoutes } from './modules/views-tasks.controller';
import { WhatsAppRoutes } from './modules/whatsapp/whatsapp.controller';
import { WorkspaceSettingsRoutes } from './modules/workspace-settings.controller';
import { WorkspacesRoutes } from './modules/workspaces.controller';
import { KeysRoutes } from './platform/keys.controller';
import { PlatformSecurityRoutes } from './platform/security.controller';
import { StaffRoutes } from './platform/staff.controller';
import { OwnerPanelRoutes, OwnerProfileRoutes } from './platform/owner.controller';
import { PlatformRoutes } from './platform/platform.controller';
import { TenantLinesRoutes } from './platform/tenant-lines.controller';
import { ManagedCallWebhookRoutes } from './modules/calling/managed-calling';
import { ManagedCallingRoutes } from './platform/managed-calling.controller';
import { PushAccountRoutes } from './platform/push-account.controller';
import { TenantModulesRoutes } from './platform/tenant-modules.controller';
import { SelfHostReleaseRoutes, SelfHostRoutes } from './platform/selfhost.controller';
import { PlatformBillingRoutes, SignupRoutes } from './platform/signup.controller';
import { SiteHitRoutes, SiteOwnerRoutes } from './platform/site-stats';
import { SiteFeatureOwnerRoutes, SiteFeatureRoutes } from './platform/site-features';
import { SiteTextOwnerRoutes, SiteTextRoutes } from './platform/site-texts';
import { SiteLegalOwnerRoutes, SiteLegalRoutes } from './platform/site-legal';
import { ConnectionsRoutes } from './platform/connections.controller';
import { CheckoutRoutes, GatewayWebhookRoutes, PaymentsAdminRoutes } from './platform/payments.controller';

/**
 * Every route group, in matching order: when two paths could match a request, the earlier group wins.
 * The order is the one the API has always used, so no request reaches a different handler than before.
 */
export const expressRoutes = [
  HrRoutes,
  AttendanceRoutes,
  FlowsRoutes,
  ReportsRoutes,
  BulkToolsRoutes,
  PrivacyRoutes,
  AccountingRoutes,
  AutomationsRoutes,
  SignupRoutes,
  PlatformBillingRoutes,
  OwnerPanelRoutes,
  SiteHitRoutes,
  SiteOwnerRoutes,
  SiteFeatureRoutes,
  SiteFeatureOwnerRoutes,
  SiteLegalRoutes,
  SiteTextRoutes,
  SiteTextOwnerRoutes,
  SiteLegalOwnerRoutes,
  ConnectionsRoutes,
  OwnerProfileRoutes,
  TenantLinesRoutes,
  TenantModulesRoutes,
  ManagedCallingRoutes,
  PushAccountRoutes,
  ManagedCallWebhookRoutes,
  GatewayWebhookRoutes,
  CheckoutRoutes,
  PaymentsAdminRoutes,
  AccessRoutes,
  GalleryRoutes,
  PublicGalleryRoutes,
  ExpensesRoutes,
  CollectionsRoutes,
  PaymentLinksRoutes,
  InvoicesRoutes,
  DirectBillsRoutes,
  SuppliersRoutes,
  PurchaseOrdersRoutes,
  PurchaseBillsRoutes,
  GstReturnsRoutes,
  BankRoutes,
  OwnAppRoutes,
  PortalAppRoutes,
  BooksRoutes,
  EInvoicesRoutes,
  EwayBillsRoutes,
  CreditNotesRoutes, LoyaltyRoutes,
  ChatbotRoutes,
  PublicChatRoutes,
  ScheduledMessagesRoutes,
  LeadRulesRoutes,
  BookingLinksRoutes,
  PublicBookingRoutes,
  ConnectedRoutes,
  ConnectCallbackRoutes,
  TrackingRoutes,
  AuthRoutes,
  WorkspacesRoutes,
  LeadsRoutes,
  IntegrationsRoutes,
  AuditRoutes,
  DashboardRoutes,
  PlatformRoutes,
  SecurityRoutes,
  OAuthRoutes,
  UsersRoutes,
  RolesRoutes,
  OrgRoutes,
  WorkspaceSettingsRoutes,
  CustomersRoutes,
  LeadImportRoutes,
  SetupGuideRoutes,
  ReadySetupRoutes,
  AnalyticsRoutes,
  LabelsScriptsRoutes,
  ViewsTasksRoutes,
  ListsRoutes,
  IvrRoutes,
  IvrRoutingRoutes,
  AiRoutes,
  AiAgentsRoutes,
  VoiceResultRoutes,
  AiCallingRoutes,
  AiCallingPublicRoutes,
  RoiRoutes,
  EmailCampaignsRoutes,
  CampaignTrackingRoutes,
  LandingPagesRoutes,
  PublicLandingRoutes,
  EventsRoutes,
  PublicEventsRoutes,
  PublicCertificatesRoutes,
  FieldRoutes,
  VideosRoutes,
  RecordingsRoutes,
  CoursesRoutes,
  AssessmentsRoutes,
  BatchesRoutes,
  MembershipsRoutes,
  PublicMembershipsRoutes,
  CheckoutPagesRoutes,
  PublicCheckoutPagesRoutes,
  CertificatesRoutes,
  VideoStreamRoutes,
  ContractsRoutes,
  SigningRoutes,
  ForecastRoutes,
  JourneysRoutes,
  SandboxRoutes,
  AppsRoutes,
  AppBuilderRoutes,
  AppReviewRoutes,
  GridRoutes,
  ChatRoutes,
  CalendarSyncRoutes,
  CustomObjectsRoutes,
  CustomRecordsRoutes,
  RelatedRecordsRoutes,
  LanguageRoutes,
  PartnersRoutes,
  PartnerPortalRoutes,
  AffiliatesRoutes,
  PublicAffiliateRoutes,
  WebsiteTrackingRoutes,
  PublicTrackingRoutes,
  CurrencyRoutes,
  PublicHelpRoutes,
  PublicSurveyRoutes,
  ChatAppsRoutes,
  MyChatLinksRoutes,
  PublicChatCommandRoutes,
  McpOAuthRoutes,
  OAuthConsentRoutes,
  McpRoutes,
  AiConnectionsRoutes,
  ExtensionRoutes,
  ExtensionSettingsRoutes,
  OrdersRoutes,
  InventoryRoutes,
  LotsRoutes,
  ShipmentsRoutes,
  WhatsAppShopRoutes,
  BulkMessagesRoutes,
  WhatsAppTemplatesRoutes,
  WhatsAppCrmRoutes,
  SocialRoutes,
  SocialPhotoRoutes,
  ReviewsRoutes,
  PublicReviewRoutes,
  FileLinkRoutes,
  StoreRoutes, PublicStoreRoutes, PosRoutes, PortalCommunityRoutes, CommunityRoutes, MyTrainingRoutes, TrainingRoutes, FileRoutes,
  PublicFileRoutes,
  RecruitRoutes,
  InterviewRoutes,
  OfferRoutes,
  PublicJobRoutes,
  PublicOfferRoutes,
  CatalogueFeedRoutes,
  ProjectsRoutes,
  PayrollRoutes,
  MyPayslipsRoutes,
  IncentivesRoutes,
  ServicesRoutes,
  SetupPartnerRoutes,
  SetupPartnersAdminRoutes,
  BusinessRoutes,
  BrandKitRoutes,
  WebsiteRoutes,
  PublicSiteRoutes,
  PlatformSiteDomainsRoutes,
  PlatformUsageRoutes,
  ComplianceRoutes,
  MyComplianceRoutes,
  SecurityCentreRoutes,
  KeysRoutes,
  PlatformSecurityRoutes,
  StaffRoutes,
  SelfHostRoutes,
  SelfHostReleaseRoutes,
  PortalRoutes,
  PortalAdminRoutes,
  NotificationsSettingsRoutes,
  DataToolsRoutes,
  LeadWorkRoutes,
  CustomActionsRoutes,
  BillingRoutes,
  SalesRoutes,
  ProcessRoutes,
  DealsRoutes,
  DeveloperRoutes,
  HooksRoutes,
  PublicFormsRoutes,
  PublicApiRoutes,
  CallsRoutes,
  CampaignsRoutes,
  DialerRoutes,
  DialerEventsRoutes,
  TicketsRoutes,
  SupportCallsRoutes,
  SurveysRoutes,
  KbRoutes,
  MobileRoutes,
  MobileCrmRoutes,
  MobileWebRoutes,
  WhatsAppRoutes,
  MessagingRoutes,
  UnsubscribeRoutes,
  AutomationRoutes,
] as ControllerRoutes[];
