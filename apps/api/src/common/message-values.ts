/** The words that can fill the blanks of a message to this lead: contact fields, the owner, our name and custom fields. */
export function leadValues(lead: { customFields: unknown; customer: { name: string; mobile: string | null; city: string | null } }, ownerName: string | null, business: string): Record<string, string> {
  const out: Record<string, string> = { name: lead.customer.name, mobile: lead.customer.mobile ?? '', city: lead.customer.city ?? '', owner: ownerName ?? '', business };
  for (const [k, v] of Object.entries((lead.customFields ?? {}) as Record<string, unknown>)) if (v !== null && v !== undefined) out[`cf:${k}`] = Array.isArray(v) ? v.join(', ') : String(v);
  return out;
}
