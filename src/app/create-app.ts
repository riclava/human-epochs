import type { Pool } from "pg";
import type { FastifyServerOptions } from "fastify";
import { createHttpApp, type HttpOptions } from "../http/app.js";
import type { RegistrationPolicy } from "../http/accounts.js";
import type { ModelClient } from "../runtime/model.js";
import { createAgentSettingsService, type ModelOptions } from "./agent-settings.js";
import { createAuthService } from "./auth.js";
import { attachBackgroundWorker } from "./background-worker.js";
import { createConversationService } from "./conversation/service.js";
import { processNextSummary } from "./conversation/summaries.js";
import { processNextMemoryExtraction } from "../objects/memories/extraction.js";
import { createWebPageImport, type WebPageSettings } from "../objects/materials/materials.js";
import { processNextDelegatedReminder } from "../objects/delegations/actions.js";
import { createAccountRecovery } from "./account-recovery.js";
import type { MailSettings } from "./mail.js";
import { createPushReminders, processNextPushReminder, type PushSettings } from "./push-reminders.js";

export function createApp(
  pool: Pool, model: ModelClient | null, settingsAdminEmails?: string, modelOptions?: ModelOptions,
  { backgroundJobs = false, logger, reviewNow, registration = { open: process.env.REGISTRATION_ENABLED === "true" }, trustProxy, production, mail = null, push = null, webPages }: {
    backgroundJobs?: boolean; logger?: FastifyServerOptions["logger"]; reviewNow?: () => Date; registration?: RegistrationPolicy;
    // How verification and password reset mail is sent; without it those features are off.
    mail?: MailSettings | null;
    // How review reminders reach devices; without it reminders are off.
    push?: PushSettings | null;
    webPages?: WebPageSettings;
  } & Pick<HttpOptions, "trustProxy" | "production"> = {},
) {
  const settings = createAgentSettingsService(pool, model, modelOptions);
  const now = reviewNow ?? (() => new Date());
  const app = createHttpApp({
    auth: createAuthService(pool, settingsAdminEmails, mail !== null),
    conversation: createConversationService(pool, settings, reviewNow),
    importWebPage: createWebPageImport(pool, webPages),
    // Mail reminders under a grant use the same mail service as account mail.
    objects: { now, emailAvailable: mail !== null },
    settings,
    pool,
    registration,
    now,
    push: createPushReminders(pool, push),
    recovery: createAccountRecovery(pool, mail, error => app.log.error({ err: error }, "mail failed")),
  }, { logger, trustProxy, production });
  if (backgroundJobs) attachBackgroundWorker(app, [
    { name: "conversation summary", run: signal => processNextSummary(pool, settings.execution, signal) },
    { name: "memory extraction", run: signal => processNextMemoryExtraction(pool, settings.execution, signal, undefined, now) },
    ...(push ? [{ name: "review reminder", run: (signal: AbortSignal) => processNextPushReminder(pool, push, now, signal) }] : []),
    ...(mail ? [{ name: "delegated reminder mail", run: (signal: AbortSignal) => processNextDelegatedReminder(pool, mail, now, signal) }] : []),
  ]);
  return app;
}
