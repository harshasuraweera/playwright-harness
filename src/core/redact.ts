// Redaction filter applied to every primitive's output (NFR-SEC-01, NFR-SEC-02).

const MASK = '[REDACTED]';

const PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, // JWT
  /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, // email
];

const CARD_LIKE = /\b\d(?:[ -]?\d){12,18}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

const known = new Set<string>();

// Values resolved from secret references are registered so they are masked verbatim wherever they appear.
export function registerSecret(value: string | undefined): void {
  if (value && value.length >= 4) known.add(value);
}

// For structured artifacts (JSON, traces): tokens, keys and emails only. Card-number masking is left out because
// a bare digit run can be a JSON number (a millisecond timestamp passes the Luhn check), and masking it breaks the file.
export function redactTokens(text: string): string {
  let out = text;
  for (const secret of known) out = out.split(secret).join(MASK);
  for (const re of PATTERNS) out = out.replace(re, MASK);
  return out;
}

export function redact(text: string): string {
  let out = text;
  for (const secret of known) out = out.split(secret).join(MASK);
  for (const re of PATTERNS) out = out.replace(re, MASK);
  return out.replace(CARD_LIKE, (m) => (luhn(m.replace(/\D/g, '')) ? MASK : m));
}
