import { isDevMode } from '../../common/env';
import { HttpException, Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type { AiModel } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { decrypt } from '../../auth/crypto';

/** Where tests point the SDK (a local stand-in); never used in production. */
// Always set explicitly: the SDK would otherwise follow an ANTHROPIC_BASE_URL in the server's environment.
const baseURL = () => (isDevMode() && process.env.AI_BASE_URL) || 'https://api.anthropic.com';

/** First day of this month in India time, as an instant. */
export function istMonthStart(now = new Date()) {
  const t = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) - 330 * 60_000);
}

/**
 * Calls Claude with the organization's own key. Every reply is JSON that matches the schema given (structured output);
 * no prompt or reply text is kept, only a usage row (feature, tokens, status) for the monthly limit.
 */
@Injectable()
export class AiService {
  constructor(private db: DbService) {}

  /** The organization's key and model, or an error when the assistant is off or this month's limit is used up. */
  private settings() {
    return this.db.tenant(async (tx) => {
      const cfg = await tx.aiSetting.findFirst();
      if (!cfg?.isEnabled || !cfg.apiKeyEnc) throw new HttpException({ code: 'AI_OFF', message: 'The AI assistant is not switched on. An admin can add the Claude key in Settings → AI assistant.' }, 400);
      const used = await tx.aiRequest.count({ where: { at: { gte: istMonthStart() }, feature: { not: 'test' } } });
      if (used >= cfg.monthlyLimit) throw new HttpException({ code: 'AI_LIMIT', message: `This month’s AI limit (${cfg.monthlyLimit} requests) is used up. An admin can raise it in Settings → AI assistant.` }, 429);
      return { apiKey: decrypt(cfg.apiKeyEnc), model: cfg.model };
    });
  }

  private logger(feature: string, model: string, refs: { leadId?: string | null; callId?: string | null }) {
    return (status: string, usage?: { input_tokens: number; output_tokens: number }, error?: string) => this.db.tenant((tx) => tx.aiRequest.create({
      data: { tenantId: tenantId(), userId: auth().userId, feature, model, status, leadId: refs.leadId ?? null, callId: refs.callId ?? null, inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0, error: error?.slice(0, 300) ?? null },
    }));
  }

  /** One request with the organization's key; SDK errors become the same clear messages everywhere. */
  private async send(feature: string, s: { apiKey: string; model: string }, refs: { leadId?: string | null; callId?: string | null }, body: Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'model' | 'betas' | 'fallbacks'>) {
    const client = new Anthropic({ apiKey: s.apiKey, baseURL: baseURL(), maxRetries: 1, timeout: 90_000 });
    const log = this.logger(feature, s.model, refs);
    try {
      // On a safety decline Claude re-runs the request on a fallback model it picks (not offered for Haiku).
      const msg = await client.beta.messages.create({
        model: s.model as AiModel,
        ...(s.model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
        ...body,
      });
      return { msg, log };
    } catch (e) {
      const [status, code, message] = e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError ? [400, 'AI_KEY_INVALID', 'Claude did not accept the key. An admin can check it in Settings → AI assistant.']
        : e instanceof Anthropic.RateLimitError ? [429, 'AI_BUSY', 'Claude is busy for this key right now. Try again in a minute.']
        : e instanceof Anthropic.BadRequestError ? [400, 'AI_REJECTED', `Claude could not take this request: ${e.message}`]
        : [502, 'AI_UNAVAILABLE', 'Claude is not reachable right now. Try again shortly.'];
      await log('error', undefined, e instanceof Error ? e.message : String(e));
      throw new HttpException({ code, message }, status as number);
    }
  }

  /**
   * One step of an agent: the conversation so far and the tools it may use (tool choice "auto"). Counts against the
   * monthly limit like any other request; the caller runs the tools and sends the results back.
   */
  async agentStep(system: string, messages: Anthropic.Beta.BetaMessageParam[], tools: Anthropic.Beta.BetaTool[], refs: { leadId?: string | null }) {
    const s = await this.settings();
    const { msg, log } = await this.send('agent', s, refs, { max_tokens: 4000, system, messages, tools, tool_choice: { type: 'auto' }, output_config: { effort: 'low' } });
    await log(msg.stop_reason === 'refusal' ? 'refused' : 'ok', msg.usage);
    return msg;
  }

  async json<T>(feature: string, schema: object, system: string, user: string, refs: { leadId?: string | null; callId?: string | null } = {}, override?: { apiKey: string; model: string }): Promise<T> {
    const s = override ?? await this.settings();
    const { msg, log } = await this.send(feature, s, refs, {
      max_tokens: 4000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: schema as Record<string, unknown> } },
    });
    if (msg.stop_reason === 'refusal') {
      await log('refused', msg.usage);
      throw new HttpException({ code: 'AI_REFUSED', message: 'Claude declined to write this. Rephrase the request and try again.' }, 422);
    }
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    try {
      const out = JSON.parse(text) as T;
      await log('ok', msg.usage);
      return out;
    } catch {
      await log('error', msg.usage, `unreadable reply (${msg.stop_reason})`);
      throw new HttpException({ code: 'AI_UNREADABLE', message: 'Claude’s reply could not be read. Try again.' }, 502);
    }
  }
}
