import { AI_CALL_LANGUAGES, AI_CALL_REPORT, AI_CALL_TONES, AI_VOICES, aiCallInstructions, firstWords, handoverTool, type AiCallLanguage, type AiCallTone, type AiCallerConfig, type AiVoice } from '@ubos/shared';
import { isDevMode } from '../../common/env';

/**
 * Bolna (bolna.ai, India), the voice provider behind AI calling: it speaks, listens and holds the phone line. Every
 * organization uses its own Bolna account and key. Only the fields its documents describe are used
 * (docs: /call, /v2/agent, /executions/{id}, /phone-numbers/all, /inbound/setup).
 */
const base = () => (isDevMode() && process.env.BOLNA_STANDIN_URL) || 'https://api.bolna.ai';

export class ProviderError extends Error {
  /** `account`: the key or the balance is the problem, so trying again does not help. */
  constructor(message: string, readonly status: number) { super(message); }
  get account() { return [401, 402, 403].includes(this.status) || /balance|credit|wallet/i.test(this.message); }
}

async function ask<T>(key: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base() + path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'UBOS-AI-Calling/1.0' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000), redirect: 'error' });
  } catch (e) { throw new ProviderError(`The voice provider could not be reached (${e instanceof Error ? e.name : 'network'})`, 0); }
  const text = await res.text();
  let r: unknown = null;
  try { r = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const m = (r as { message?: unknown } | null)?.message;
    throw new ProviderError(res.status === 401 || res.status === 403 ? 'The voice provider did not accept the API key' : `The voice provider answered ${res.status}${typeof m === 'string' ? `: ${m.slice(0, 200)}` : ''}`, res.status);
  }
  return r as T;
}
const enc = encodeURIComponent;

export interface ProviderNumber { id: string; phone: string; company: string }
export interface Execution {
  id: string; agent_id: string; status: string; conversation_duration?: number | null; answered_by_voice_mail?: boolean | null; error_message?: string | null; transcript?: string | null; summary?: string | null; extracted_data?: unknown; created_at?: string;
  telephony_data?: { to_number?: string | null; from_number?: string | null; recording_url?: string | null; call_type?: string | null; duration?: string | number | null; ring_duration?: number | null } | null;
  transfer_call_data?: { status?: string | null; to_number?: string | null; duration?: string | number | null } | null;
}
type VoiceSetup = Omit<AiCallerConfig, 'handover'> & { handover: { name: string; mobile: string }[]; maxMinutes: number; telephony: string | null };
type Links = { webhook: string; lookup: string; lookupToken: string };

const synthesizer = (c: VoiceSetup, language: string) => ({ provider: 'sarvam', provider_config: { voice: AI_VOICES[c.voice as AiVoice].label, voice_id: c.voice, model: 'bulbul:v3', language: AI_CALL_LANGUAGES[language as AiCallLanguage].code, speed: AI_CALL_TONES[c.tone as AiCallTone].speed }, stream: true, buffer_size: 150 });

/** One AI caller as the provider's agent. Incoming and outgoing calls are two agents: they say and do different things. */
export function agentBody(c: VoiceSetup, business: string, direction: 'in' | 'out', links: Links) {
  const line = { provider: c.telephony ?? 'plivo', format: 'wav' };
  const others = c.extraLanguages.filter((l) => AI_CALL_LANGUAGES[l as AiCallLanguage].code !== AI_CALL_LANGUAGES[c.language as AiCallLanguage].code);
  const tools = c.isActive ? c.handover.map((p, i) => ({ p, name: handoverTool(i) })) : [];
  const llm = { provider: 'openai', family: 'openai', model: 'gpt-4.1-mini', agent_flow_type: 'streaming', temperature: 0.2 };
  return {
    agent_config: {
      agent_name: `UBOS ${c.name} (${direction === 'in' ? 'answers' : 'calls'})`.slice(0, 80),
      agent_type: 'other',
      agent_welcome_message: firstWords(c, business, direction, '{customer_name}'),
      webhook_url: links.webhook,
      ...(direction === 'in' ? { ingest_source_config: { source_type: 'api', source_url: links.lookup, source_auth_token: links.lookupToken } } : {}),
      tasks: [
        {
          task_type: 'conversation',
          toolchain: { execution: 'parallel', pipelines: [['transcriber', 'llm', 'synthesizer']] },
          tools_config: {
            llm_agent: { agent_type: 'simple_llm_agent', agent_flow_type: 'streaming', llm_config: { ...llm, max_tokens: 180 } },
            transcriber: { provider: 'sarvam', model: 'saaras:v4', language: AI_CALL_LANGUAGES[c.language as AiCallLanguage].code, stream: true, endpointing: 500 },
            synthesizer: synthesizer(c, c.language),
            input: line, output: line,
            ...(others.length ? { multilingual_config: { enabled: true, active_language: AI_CALL_LANGUAGES[c.language as AiCallLanguage].code, languages: Object.fromEntries([c.language, ...others].map((l) => [AI_CALL_LANGUAGES[l as AiCallLanguage].code, { transcriber: { provider: 'sarvam', model: 'saaras:v4', language: AI_CALL_LANGUAGES[l as AiCallLanguage].code }, synthesizer: synthesizer(c, l) }])) } } : {}),
            ...(tools.length ? { api_tools: {
              tools: tools.map(({ p, name }) => ({ name, key: 'transfer_call', description: `Connects the call to ${p.name}, a person of the team. Use it only as the instructions say.`, parameters: { type: 'object', properties: { call_sid: { type: 'string', description: 'unique call id' } }, required: ['call_sid'] } })),
              tools_params: Object.fromEntries(tools.map(({ p, name }) => [name, { method: 'POST', url: null, api_token: null, param: JSON.stringify({ call_transfer_number: p.mobile, call_sid: '%(call_sid)s' }) }])),
            } } : {}),
          },
          task_config: { call_terminate: c.maxMinutes * 60, hangup_after_silence: 15, voicemail: direction === 'out', number_of_words_for_interruption: 2 },
        },
        { task_type: 'extraction', toolchain: { execution: 'sequential', pipelines: [['llm']] }, tools_config: { llm_agent: { agent_type: 'simple_llm_agent', agent_flow_type: 'streaming', llm_config: { ...llm, max_tokens: 500, temperature: 0, request_json: true, extraction_details: AI_CALL_REPORT } } } },
      ],
    },
    agent_prompts: { task_1: { system_prompt: aiCallInstructions(c, business, direction) }, task_2: { system_prompt: `Read the phone call and answer as JSON with exactly these keys:\n${AI_CALL_REPORT}` } },
  };
}

export const bolna = {
  /** Whether the key works. */
  check: (key: string) => ask<unknown>(key, 'GET', '/user/me'),
  async numbers(key: string): Promise<ProviderNumber[]> {
    const r = await ask<unknown>(key, 'GET', '/phone-numbers/all');
    return (Array.isArray(r) ? r : []).filter((n) => typeof n?.id === 'string' && typeof n?.phone_number === 'string' && n.telephony_provider !== 'whatsapp').slice(0, 200).map((n) => ({ id: n.id, phone: n.phone_number, company: typeof n.telephony_provider === 'string' ? n.telephony_provider : 'plivo' }));
  },
  /** Makes the agent, or changes the one that exists. Gives its id. */
  async saveAgent(key: string, id: string | null, body: object): Promise<string> {
    if (id) {
      try { await ask(key, 'PUT', `/v2/agent/${enc(id)}`, body); return id; }
      catch (e) { if (!(e instanceof ProviderError && [400, 404].includes(e.status))) throw e; } // deleted there, or another account: made again
    }
    const r = await ask<{ agent_id?: unknown }>(key, 'POST', '/v2/agent', body);
    if (typeof r?.agent_id !== 'string') throw new ProviderError('The voice provider gave no agent id', 502);
    return r.agent_id;
  },
  removeAgent: (key: string, id: string) => ask(key, 'DELETE', `/v2/agent/${enc(id)}`),
  answerWith: (key: string, agentId: string, phoneNumberId: string) => ask(key, 'POST', '/inbound/setup', { agent_id: agentId, phone_number_id: phoneNumberId }),
  async call(key: string, c: { agentId: string; to: string; from: string | null; data: Record<string, string> }): Promise<string> {
    const r = await ask<{ execution_id?: unknown }>(key, 'POST', '/call', { agent_id: c.agentId, recipient_phone_number: c.to, ...(c.from ? { from_phone_number: c.from } : {}), user_data: { ...c.data, timezone: 'Asia/Kolkata' } });
    if (typeof r?.execution_id !== 'string') throw new ProviderError('The voice provider did not start the call', 502);
    return r.execution_id;
  },
  execution: (key: string, id: string) => ask<Execution>(key, 'GET', `/executions/${enc(id)}`),
};
