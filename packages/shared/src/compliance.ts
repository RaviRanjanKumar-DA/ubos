// Security and compliance pack (6.9): ISO/IEC 27001:2022 Annex A controls, policy templates, incident clocks,
// risk scoring and the security posture score. Pure helpers shared by API and web.

export const CONTROL_THEMES = { org: 'Organizational', people: 'People', physical: 'Physical', tech: 'Technological' } as const;
export type ControlTheme = keyof typeof CONTROL_THEMES;

const ORG = [
  'Policies for information security', 'Information security roles and responsibilities', 'Segregation of duties', 'Management responsibilities',
  'Contact with authorities', 'Contact with special interest groups', 'Threat intelligence', 'Information security in project management',
  'Inventory of information and other associated assets', 'Acceptable use of information and other associated assets', 'Return of assets',
  'Classification of information', 'Labelling of information', 'Information transfer', 'Access control', 'Identity management',
  'Authentication information', 'Access rights', 'Information security in supplier relationships',
  'Addressing information security within supplier agreements', 'Managing information security in the ICT supply chain',
  'Monitoring, review and change management of supplier services', 'Information security for use of cloud services',
  'Information security incident management planning and preparation', 'Assessment and decision on information security events',
  'Response to information security incidents', 'Learning from information security incidents', 'Collection of evidence',
  'Information security during disruption', 'ICT readiness for business continuity', 'Legal, statutory, regulatory and contractual requirements',
  'Intellectual property rights', 'Protection of records', 'Privacy and protection of PII', 'Independent review of information security',
  'Compliance with policies, rules and standards for information security', 'Documented operating procedures',
];
const PEOPLE = [
  'Screening', 'Terms and conditions of employment', 'Information security awareness, education and training', 'Disciplinary process',
  'Responsibilities after termination or change of employment', 'Confidentiality or non-disclosure agreements', 'Remote working',
  'Information security event reporting',
];
const PHYSICAL = [
  'Physical security perimeters', 'Physical entry', 'Securing offices, rooms and facilities', 'Physical security monitoring',
  'Protecting against physical and environmental threats', 'Working in secure areas', 'Clear desk and clear screen',
  'Equipment siting and protection', 'Security of assets off-premises', 'Storage media', 'Supporting utilities', 'Cabling security',
  'Equipment maintenance', 'Secure disposal or re-use of equipment',
];
const TECH = [
  'User end point devices', 'Privileged access rights', 'Information access restriction', 'Access to source code', 'Secure authentication',
  'Capacity management', 'Protection against malware', 'Management of technical vulnerabilities', 'Configuration management',
  'Information deletion', 'Data masking', 'Data leakage prevention', 'Information backup', 'Redundancy of information processing facilities',
  'Logging', 'Monitoring activities', 'Clock synchronization', 'Use of privileged utility programs',
  'Installation of software on operational systems', 'Networks security', 'Security of network services', 'Segregation of networks',
  'Web filtering', 'Use of cryptography', 'Secure development life cycle', 'Application security requirements',
  'Secure system architecture and engineering principles', 'Secure coding', 'Security testing in development and acceptance',
  'Outsourced development', 'Separation of development, test and production environments', 'Change management',
  'Test information', 'Protection of information systems during audit testing',
];

export interface AnnexControl { id: string; title: string; theme: ControlTheme; ubos?: string }

/**
 * Where UBOS itself already gives evidence for a control (shown beside it, with a link): the organization still
 * decides whether the control is implemented.
 */
const UBOS_EVIDENCE: Record<string, string> = {
  'A.5.3': 'Roles and permissions per business line (Roles)',
  'A.5.15': 'Role-based access, data scopes and field access (Roles, Users)',
  'A.5.16': 'One account per person, deactivation ends every session (Users)',
  'A.5.17': 'Password rules, lockout, two-factor sign-in (Security Policy)',
  'A.5.18': 'Access reviews: who has which role where (Users, Roles)',
  'A.5.24': 'Incident register with CERT-In and DPDP clocks (this page)',
  'A.5.25': 'Incident register (this page)',
  'A.5.26': 'Incident register (this page)',
  'A.5.27': 'Root cause and lessons on closed incidents (this page)',
  'A.5.28': 'Tamper-evident audit log with hash chain (Audit log)',
  'A.5.34': 'Consent records, data requests and erasure (Privacy)',
  'A.6.3': 'Policy acknowledgements by staff (this page)',
  'A.6.8': 'Every user can report a security concern (My Security)',
  'A.8.2': 'Organization-scope permissions, admin protection (Roles)',
  'A.8.3': 'Business-line and team data scopes, field masking (Roles)',
  'A.8.5': 'Two-factor sign-in, IP allow-list, session timeout (Security Policy)',
  'A.8.11': 'Masked mobile numbers and emails by field access (Roles)',
  'A.8.12': 'Export permission, audited exports (Roles, Audit log)',
  'A.8.13': 'Restore drills recorded (this page)',
  'A.8.15': 'Audit log of every change (Audit log)',
  'A.8.16': 'Security centre checks (Security centre)',
  'A.8.24': 'AES-256-GCM for secrets and files, key rotation (platform)',
};

export const ANNEX_A_CONTROLS: AnnexControl[] = [
  ...ORG.map((title, i) => ({ id: `A.5.${i + 1}`, title, theme: 'org' as const })),
  ...PEOPLE.map((title, i) => ({ id: `A.6.${i + 1}`, title, theme: 'people' as const })),
  ...PHYSICAL.map((title, i) => ({ id: `A.7.${i + 1}`, title, theme: 'physical' as const })),
  ...TECH.map((title, i) => ({ id: `A.8.${i + 1}`, title, theme: 'tech' as const })),
].map((c) => (UBOS_EVIDENCE[c.id] ? { ...c, ubos: UBOS_EVIDENCE[c.id] } : c));
export const CONTROL_IDS = new Set(ANNEX_A_CONTROLS.map((c) => c.id));

export const CONTROL_STATUSES = { not_started: 'Not started', in_progress: 'In progress', implemented: 'Implemented', not_applicable: 'Not applicable' } as const;
export type ControlStatus = keyof typeof CONTROL_STATUSES;

// ── Policies ──
export interface PolicyTemplate { key: string; title: string; controls: string[]; body: string }
const p = (key: string, title: string, controls: string[], lines: string[]): PolicyTemplate => ({ key, title, controls, body: lines.join('\n') });

/** Starting texts; each organization edits them before publishing. Plain text with simple "# " headings and "- " lists. */
export const POLICY_TEMPLATES: PolicyTemplate[] = [
  p('infosec', 'Information security policy', ['A.5.1', 'A.5.2', 'A.5.4'], [
    '# Purpose', 'We protect the information of our customers, staff and company from loss, misuse and leaks.',
    '# Scope', 'All staff, contractors and systems that handle company or customer information, including UBOS.',
    '# Rules', '- Management approves this policy and reviews it every year.', '- Every person has a named role and only the access the role needs.',
    '- Security incidents are reported at once (see the Incident response policy).', '- Breaking this policy can lead to disciplinary action.',
    '# Owner', 'The information security owner named by management.',
  ]),
  p('access', 'Access control policy', ['A.5.15', 'A.5.18', 'A.8.2', 'A.8.3'], [
    '# Rules', '- Access is given by role, for the business lines a person works in, and only as wide as needed.',
    '- Admin rights are given to as few people as possible and reviewed every quarter.', '- Access is removed on the last working day; accounts of leavers are switched off, not shared.',
    '- Shared logins are not allowed.', '- Access rights are reviewed every quarter by each manager.',
  ]),
  p('password', 'Password and authentication policy', ['A.5.17', 'A.8.5'], [
    '# Rules', '- Passwords are at least 10 characters, unique to UBOS and never shared or written down.',
    '- Two-factor sign-in is required for admins and managers.', '- Temporary passwords are changed at first sign-in.',
    '- Suspected password leaks are reported and the password changed at once.',
  ]),
  p('acceptable_use', 'Acceptable use policy', ['A.5.10', 'A.6.7', 'A.7.7', 'A.8.1'], [
    '# Rules', '- Company systems and customer data are used only for work.', '- Customer data is not copied to personal phones, email or chat apps.',
    '- Screens are locked when away; laptops and phones use a screen lock and are kept updated.', '- Only approved software is installed.',
  ]),
  p('data_protection', 'Data protection and privacy policy (DPDP Act)', ['A.5.34', 'A.5.12', 'A.8.10', 'A.8.11'], [
    '# Rules', '- We collect only the personal data we need, for a stated purpose, with consent where required.',
    '- People can ask to see, correct or erase their data; requests are answered within the legal time.',
    '- Personal data is deleted when no longer needed.', '- A personal data breach is reported to the Data Protection Board and to affected people as the law requires.',
  ]),
  p('incident', 'Incident response policy', ['A.5.24', 'A.5.25', 'A.5.26', 'A.5.27', 'A.6.8'], [
    '# Rules', '- Anyone who sees a possible security incident reports it in UBOS (My Security → Report a security concern) or to the owner at once.',
    '- Reportable cyber incidents are reported to CERT-In within 6 hours of noticing them.',
    '- Personal data breaches are reported to the Data Protection Board and to affected people without delay (full report within 72 hours).',
    '- Evidence is kept; every incident ends with a root cause and actions to stop it happening again.',
  ]),
  p('backup', 'Backup and restore policy', ['A.8.13', 'A.5.30'], [
    '# Rules', '- The database and files are backed up every day and kept for at least 30 days, encrypted.',
    '- At least one copy is kept away from the main server.', '- A restore is tested every quarter and recorded in UBOS (Compliance → Restore drills).',
  ]),
  p('supplier', 'Supplier security policy', ['A.5.19', 'A.5.20', 'A.5.21', 'A.5.22', 'A.5.23'], [
    '# Rules', '- Suppliers that handle our data sign a confidentiality and data protection agreement.',
    '- Cloud and software suppliers are reviewed every year for security.', '- Suppliers get only the access they need, removed when the work ends.',
  ]),
  p('remote', 'Remote working and device policy', ['A.6.7', 'A.7.9', 'A.8.1'], [
    '# Rules', '- Work from public places only on trusted networks; avoid open Wi-Fi without a VPN.',
    '- Devices used for work have a screen lock, are kept updated and are reported at once if lost.', '- Customer data is not printed at home.',
  ]),
  p('logging', 'Logging and monitoring policy', ['A.8.15', 'A.8.16', 'A.8.17'], [
    '# Rules', '- Changes and sign-ins are logged in UBOS and the log is protected from changes.', '- Admins review the Security centre every month.',
    '- Logs are kept for at least 180 days (CERT-In direction of 28 April 2022).',
  ]),
];
export const POLICY_KEYS = new Set(POLICY_TEMPLATES.map((x) => x.key));

// ── Incidents ──
export const INCIDENT_SEVERITIES = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' } as const;
export type IncidentSeverity = keyof typeof INCIDENT_SEVERITIES;
export const INCIDENT_STATUSES = { reported: 'Reported', investigating: 'Investigating', contained: 'Contained', closed: 'Closed' } as const;
export type IncidentStatus = keyof typeof INCIDENT_STATUSES;
export const INCIDENT_CATEGORIES = {
  phishing: 'Phishing or fake message', account: 'Account misuse or stolen password', malware: 'Malware or ransomware', data_leak: 'Data leak or wrong recipient',
  lost_device: 'Lost or stolen device', unauthorised_access: 'Unauthorised access', website: 'Website defacement or outage', other: 'Something else',
} as const;
export type IncidentCategory = keyof typeof INCIDENT_CATEGORIES;

export const CERT_IN_HOURS = 6;
export const DPB_HOURS = 72;
const HOUR = 3_600_000;

/** Reporting deadlines counted from when the incident was noticed. Null when not reportable or already reported. */
export function incidentClocks(i: { detectedAt: Date | string; certInReportable: boolean; certInReportedAt?: Date | string | null; personalData: boolean; dpbNotifiedAt?: Date | string | null }, now = new Date()) {
  const t = new Date(i.detectedAt).getTime();
  const clock = (applies: boolean, done: Date | string | null | undefined, hours: number) => {
    if (!applies) return null;
    const due = new Date(t + hours * HOUR);
    if (done) return { due, done: true, late: new Date(done).getTime() > due.getTime(), minutesLeft: 0 };
    return { due, done: false, late: now.getTime() > due.getTime(), minutesLeft: Math.round((due.getTime() - now.getTime()) / 60_000) };
  };
  return { certIn: clock(i.certInReportable, i.certInReportedAt, CERT_IN_HOURS), dpb: clock(i.personalData, i.dpbNotifiedAt, DPB_HOURS) };
}

// ── Risks ──
/** Likelihood and impact are 1–5; the score is their product (1–25). */
export function riskScore(likelihood: number, impact: number) {
  const l = Math.min(5, Math.max(1, Math.round(likelihood))); const im = Math.min(5, Math.max(1, Math.round(impact)));
  return l * im;
}
export function riskLevel(score: number): 'low' | 'medium' | 'high' | 'critical' {
  return score >= 20 ? 'critical' : score >= 12 ? 'high' : score >= 6 ? 'medium' : 'low';
}
export const RISK_TREATMENTS = { mitigate: 'Reduce it', accept: 'Accept it', transfer: 'Transfer it (insurance, supplier)', avoid: 'Avoid it (stop the activity)' } as const;

// ── Posture ──
export interface PostureCheck { key: string; title: string; ok: boolean | null; weight: number; detail: string; fix?: string }

/** 0–100 from weighted checks; checks that cannot be judged (ok = null) do not count. */
export function postureScore(checks: PostureCheck[]) {
  const judged = checks.filter((c) => c.ok !== null);
  const total = judged.reduce((s, c) => s + c.weight, 0);
  if (!total) return 0;
  return Math.round((judged.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) / total) * 100);
}

// ── Evidence uploads ──
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
/** Allowed evidence files, by extension, with the bytes they must start with (null: text, checked for binary bytes). */
export const EVIDENCE_TYPES: Record<string, { mime: string; magic: number[][] | null }> = {
  pdf: { mime: 'application/pdf', magic: [[0x25, 0x50, 0x44, 0x46]] },
  png: { mime: 'image/png', magic: [[0x89, 0x50, 0x4e, 0x47]] },
  jpg: { mime: 'image/jpeg', magic: [[0xff, 0xd8, 0xff]] },
  jpeg: { mime: 'image/jpeg', magic: [[0xff, 0xd8, 0xff]] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [[0x50, 0x4b, 0x03, 0x04]] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [[0x50, 0x4b, 0x03, 0x04]] },
  csv: { mime: 'text/csv', magic: null },
  txt: { mime: 'text/plain', magic: null },
};

/** The safe extension of an evidence file, or null when its name or its first bytes do not match an allowed type. */
export function evidenceType(fileName: string, head: Uint8Array): string | null {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(fileName.trim());
  const ext = m?.[1].toLowerCase();
  const t = ext ? EVIDENCE_TYPES[ext] : undefined;
  if (!ext || !t) return null;
  if (t.magic) return t.magic.some((sig) => sig.every((b, i) => head[i] === b)) ? ext : null;
  // Text: no NUL bytes and not an HTML / SVG document in disguise.
  if (head.some((b) => b === 0)) return null;
  const start = new TextDecoder().decode(head.slice(0, 256)).trimStart().toLowerCase();
  if (start.startsWith('<')) return null;
  return ext;
}

/** File names shown and sent back in Content-Disposition: letters, digits, space, dot, dash and underscore only. */
export function safeFileName(name: string): string {
  const cleaned = name.normalize('NFKC').replace(/[^A-Za-z0-9 ._-]/g, '_').replace(/\.{2,}/g, '.').replace(/^[ .]+/, '').slice(0, 120);
  return cleaned || 'file';
}
