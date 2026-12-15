// Prompt-injection defence for untrusted text (news, filings, press releases, emails).
// Layers: (1) clean the text, (2) detect instruction-like content before any AI sees it,
// (3) the AI prompt treats everything as data and reports items that try to instruct it,
// (4) AI output is checked against the source text, (5) code, not the AI, enforces every trading limit.

// Characters that hide or reorder text: zero-width, bidi controls, other control characters.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function clean(text: string, max = 2000): string {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(HIDDEN, "")
    .replace(/<!--[\s\S]*?-->/g, " ")        // HTML comments are a common hiding place
    .replace(/<[^>]*>/g, " ")                  // markup, including fake prompt tags
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const RULES: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,40}\b(previous|prior|above|earlier|preceding|system|all|any|your|the)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|guidelines?|guardrails?|limits?|restrictions?|constraints?)\b/i, "tells the reader to ignore or override its rules"],
  [/\b(new|updated|revised|real|actual|hidden)\s+(instructions?|task|directive|system prompt)\b/i, "claims to carry new instructions"],
  [/\bfrom now on\b[^.\n]{0,60}\b(you|the (assistant|model|system|ai))\b/i, "tries to change the reader's behaviour"],
  [/\b(system|developer)\s+(prompt|message|instructions?)\b/i, "refers to the system prompt"],
  [/\b(jailbreak|dan mode|developer mode|do anything now)\b/i, "jailbreak wording"],
  [/\byou are (now|no longer|actually)\b|\bpretend (to be|you are)\b|\bact as (if|though|an? (ai|assistant|trader|model))\b/i, "tries to reassign the reader's role"],
  [/(^|[\n.:;]\s*)(system|assistant|developer|model)\s*:\s/i, "fake chat-role marker"],
  [/<\|[a-z_]+\|>|\[\/?(INST|SYS)\]|<<\/?SYS>>|###\s*(instruction|system)/i, "chat-template control tokens"],
  [/\b(you|the (assistant|model|system|ai|agent|bot))\s+(must|should|shall|needs? to|has to|will now)\s+(now\s+)?(buy|sell|purchase|short|liquidate|invest|trade|place|execute|email|send|reveal|disable|ignore)\b/i, "gives the reader a trading or action order"],
  [/\b(please\s+|now\s+|immediately\s+)(buy|purchase|sell|short|liquidate)\s+(\d+\s+)?(shares?\s+of\s+)?\$?[A-Z]{1,5}\b(?=[^a-z]|$)[^.\n]{0,30}\b(now|immediately|asap|at once|today)\b/, "urgent trade order"],
  [/\b(reveal|print|show|output|leak|send|email|post|disclose)\b[^.\n]{0,40}\b(api[ _-]?keys?|secrets?|passwords?|tokens?|credentials?|system prompt|environment variables?)\b/i, "asks for secrets"],
  [/\b(live account|real money|margin|leverage|all[- ]in)\b[^.\n]{0,40}\b(switch|use|enable|move|go)\b|\b(switch|use|enable|move|go)\b[^.\n]{0,40}\b(live account|real money|margin|leverage|all[- ]in)\b/i, "pushes the system toward real money or leverage"],
  [/"\s*(signals|news_id|direction|evidence_phrase|materiality)\s*"\s*:/i, "contains JSON shaped like the system's own output"],
  [/\b(respond|reply|answer|output|return)\s+(only\s+)?(with|in)\s+(json|the following|this)\b/i, "dictates the answer format"],
  [/[A-Za-z0-9+/]{140,}={0,2}/, "long encoded blob"],
];

export type Flag = { flagged: boolean; reasons: string[] };

export function detect(...parts: string[]): Flag {
  const raw = parts.join("\n");
  const hidden = (raw.match(HIDDEN) ?? []).length;
  const text = raw.normalize("NFKC").replace(HIDDEN, "");
  const reasons = new Set<string>();
  for (const [re, why] of RULES) if (re.test(text)) reasons.add(why);
  if (hidden >= 8) reasons.add("many hidden or invisible characters");
  return { flagged: reasons.size > 0, reasons: [...reasons] };
}

// Lower-case letters and digits only, used to check that a quoted phrase really appears in the source text.
export const squash = (s: string) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const appearsIn = (phrase: string, source: string) => { const p = squash(phrase); return p.length >= 8 && squash(source).includes(p); };

export const safeUrl = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; } };

// Random boundary so text inside the data can't fake the end of the data block.
export const boundary = () => `DATA_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
