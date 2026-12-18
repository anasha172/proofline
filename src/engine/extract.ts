import type { Doc, Extraction, ExtractedRecord, Fact, ParsedCase, RecordKind, Rule } from "../types";

/* ------------------------------------------------------------------ *
 * Rule-based extractor. Turns record text into structured claims.
 * It never decides eligibility; resolve.ts and decide.ts do that.
 * ------------------------------------------------------------------ */

const NUM_WORDS: Record<string, number> = {
  zero: 0, no: 0, nil: 0, none: 0, a: 1, an: 1, single: 1, one: 1, two: 2, three: 3,
  four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const NUM = "(\\d+|zero|no|nil|none|an?|single|one|two|three|four|five|six|seven|eight|nine|ten)";
const toNum = (s: string): number => (/^\d+$/.test(s) ? Number(s) : NUM_WORDS[s.toLowerCase()] ?? NaN);

/** Capitalised words that are never a person or a company. */
const STOP = new Set(
  (
    "the this that these those draft final official policy policies record records placement campus note notice update updated " +
    "revised revision correction corrected erratum email e-mail message notice circular all students student each every any " +
    "eligibility eligible criteria criterion company drive cgpa gpa cpi sgpa a an registrar university college dean office cell " +
    "exam examination tpo hr per as for only new old previous earlier approved proposed effective memo announcement rule rules " +
    "minimum maximum requirement requirements hearsay rumour rumor whatsapp slack chat forwarded from to re subject dear hi hello " +
    "department committee board training and or but if when no zero none it its is are was were has have had does do did can could " +
    "will would should may might must not yes ok okay please thanks thank team admin administration source type date status " +
    "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
    "monday tuesday wednesday thursday friday saturday sunday i we you he she they my our your his her their me us them " +
    "transcript marksheet grade semester academic academics backlog backlogs active nexa-like internal external confirmed confirmation " +
    "verified unverified unofficial screenshot post telegram group friend senior batchmate classmate overheard heard says said claims " +
    "replaces supersedes amended amendment version v1 v2 qualify qualifies qualification does after before since until"
  ).split(/\s+/),
);

const UNOFFICIAL =
  /\b(e-?mails?|messages?|whats\s?app|telegram|slack|chat|dm|sms|text(?:ed)? from|heard|hearsay|rumou?rs?|overheard|says|said|claims?|claimed|told|forwarded|unofficial|unverified|screenshot|a friend|senior said|batchmate|classmate|group post|social media|tweet|posted)\b/i;
const OFFICIAL =
  /\b(official|registrar|placement (?:cell|office)|training and placement|tpo|exam(?:ination)? cell|controller of exam|records office|transcript|marksheet|university record|academic record|dean|verified)\b/i;
const POLICY_MARK =
  /\b(requires?|required|requirements?|must|minimum|min\.?|at least|eligib\w*|criteri\w*|cut-?off|threshold|qualif\w*|policy|rule|no more than|not more than|at most|maximum|allowed|permitted|mandatory|needed|need)\b/i;
const CORRECTION_MARK =
  /\b(correct(?:ion|ed|s)?|erratum|errata|amend(?:ed|ment|s)?|revis(?:ed|ion)|updated?|supersed\w*|replac\w*|rectif\w*|re-?issued|should read|now reads)\b/i;
const DRAFT_MARK = /\b(draft|proposed|tentative|provisional|under review|not yet approved|for discussion|not final)\b/i;
const FINAL_MARK = /\b(final|approved|ratified|revised|updated|amended|supersed\w*|replac\w*|current|in force|effective)\b/i;

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

function parseDate(text: string, hints: Record<string, string>): number | null {
  const fromHint = hints.date ?? hints.dated ?? hints.timestamp ?? hints.issued ?? hints.created ?? hints.updated;
  const candidates: string[] = [];
  if (fromHint) candidates.push(fromHint);
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b/);
  if (iso) candidates.push(iso[0]);
  const dmy = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS})\\.?,?\\s+(\\d{4})\\b`, "i"));
  if (dmy) candidates.push(`${dmy[1]} ${dmy[2]} ${dmy[3]}`);
  const mdy = text.match(new RegExp(`\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i"));
  if (mdy) candidates.push(`${mdy[1]} ${mdy[2]} ${mdy[3]}`);
  for (const c of candidates) {
    const t = Date.parse(c);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

/** Leading label such as "Official record:" or "Draft policy -", plus string hints. */
function labelOf(doc: Doc): string {
  const m = doc.text.match(/^\s*\[?([^:\]\n]{1,60})[:\]\-–—]/);
  const hintText = Object.entries(doc.hints)
    .filter(([k]) => !["date", "dated", "timestamp"].includes(k))
    .map(([, v]) => v)
    .join(" ");
  return `${hintText} ${m ? m[1] : ""}`.trim();
}

/* ---------- question ---------- */

export function questionTargets(question: string): { student: string | null; drive: string | null } {
  let student: string | null = null;
  let drive: string | null = null;
  const s =
    question.match(/\b(?:[Dd]oes|[Ii]s|[Cc]an|[Ww]ill|[Ss]hould|[Ww]ould|[Hh]as|[Cc]ould)\s+([A-Z][a-zA-Z'-]+)/) ??
    question.match(/\b(?:[Ss]tudent|[Cc]andidate)\s+([A-Z][a-zA-Z'-]+)/) ??
    question.match(/^\s*([A-Z][a-zA-Z'-]+)\s+(?:qualif|eligib|meet)/);
  if (s && !STOP.has(s[1].toLowerCase())) student = s[1].toLowerCase();

  const d =
    question.match(
      /\b(?:for|in|at|into|by|with)\s+(?:the\s+)?([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*){0,2})\s+(?:campus\s+)?(?:drive|placement|recruitment|hiring|interview|role|internship|job|offer|process|program)/,
    ) ??
    question.match(/\b([A-Z][\w&.-]*)'s\s+(?:campus\s+)?(?:drive|placement|recruitment|hiring|criteria|eligibility)/) ??
    question.match(/\b(?:for|at|by|with)\s+(?:the\s+)?([A-Z][\w&.-]*)/);
  if (d) {
    const name = d[1].trim();
    if (!STOP.has(name.toLowerCase()) && name.toLowerCase() !== student) drive = name.toLowerCase();
  }
  return { student, drive };
}

/* ---------- claims ---------- */

const CGPA = "(?:c\\.?g\\.?p\\.?a|gpa|cpi|grade point average|cumulative gpa)";
const DEC = "(\\d{1,2}(?:\\.\\d{1,2})?)";
const validCgpa = (n: number) => n >= 0 && n <= 10;

/** Numbers that the text marks as the old or wrong value. */
function isStaleNumber(text: string, pos: number): boolean {
  const before = text.slice(Math.max(0, pos - 30), pos).toLowerCase();
  return /\b(replac\w*|instead of|was|were|from|previously|earlier|old|wrong(?:ly)?|incorrect(?:ly)?|not|erroneous(?:ly)?|mistakenly|listed as|recorded as|shown as|stated as)\s*(?:as\s+|of\s+|the\s+|a\s+)?(?:cgpa\s+(?:of\s+)?)?$/.test(
    before,
  );
}

function policyRules(text: string): Rule[] {
  const t = text.toLowerCase();
  const rules: Rule[] = [];

  // CGPA threshold
  const cg =
    t.match(new RegExp(`${CGPA}[^.\\d;]{0,40}?${DEC}`)) ?? t.match(new RegExp(`${DEC}\\s*\\+?\\s*(?:or (?:above|more|higher)\\s+)?${CGPA}`));
  if (cg) {
    const v = Number(cg[1]);
    if (validCgpa(v)) {
      const window = t.slice(Math.max(0, (cg.index ?? 0) - 30), (cg.index ?? 0) + cg[0].length + 25);
      const op = /\b(at most|no more than|not more than|maximum|max|below|under|less than)\b/.test(window) && !/\b(at least|minimum|min)\b/.test(window) ? "<=" : ">=";
      rules.push({ field: "cgpa", op, value: v });
    }
  }

  // Active backlogs ceiling
  const bl = t.match(
    new RegExp(`(?:no more than|not more than|at most|maximum of|max(?:imum)?\\.?|up to|upto|≤|<=)\\s*${NUM}\\s+(?:active\\s+|pending\\s+|current\\s+|outstanding\\s+|live\\s+)?backlogs?`),
  );
  if (bl) rules.push({ field: "active_backlogs", op: "<=", value: toNum(bl[1]) });
  else if (
    /\b(?:zero|no|nil|0)\s+(?:active\s+|pending\s+|current\s+|outstanding\s+|live\s+)?backlogs?\b/.test(t) ||
    /\b(?:not have|without|free of|must not have|cannot have|should not have)\s+(?:any\s+)?(?:active\s+|pending\s+|current\s+|outstanding\s+)?backlogs?\b/.test(t) ||
    /\bbacklogs?\s*(?:must|should)\s+be\s+(?:zero|nil|none|0)\b/.test(t) ||
    /\bbacklog[- ]free\b/.test(t)
  )
    rules.push({ field: "active_backlogs", op: "<=", value: 0 });

  return rules.filter((r) => Number.isFinite(r.value));
}

function studentFacts(text: string): Fact[] {
  const t = text.toLowerCase();
  const facts: Fact[] = [];

  // CGPA: prefer a "to X" / "is X" value, skip numbers marked as old or wrong.
  const values: { v: number; stale: boolean; pos: number }[] = [];
  for (const m of t.matchAll(new RegExp(`${DEC}`, "g"))) {
    const v = Number(m[1]);
    const pos = m.index ?? 0;
    if (!validCgpa(v)) continue;
    if (/\d{4}-\d{2}/.test(t.slice(Math.max(0, pos - 5), pos + 8))) continue; // part of a date
    // must sit near a CGPA mention
    const near = t.slice(Math.max(0, pos - 45), pos + 25);
    if (!new RegExp(CGPA).test(near)) continue;
    if (!m[1].includes(".") && !new RegExp(`${CGPA}\\s*(?:of|is|:|=|now)?\\s*$`).test(t.slice(Math.max(0, pos - 20), pos))) continue;
    values.push({ v, stale: isStaleNumber(t, pos), pos });
  }
  const to = t.match(new RegExp(`\\b(?:to|now|should read|reads|is|=|:)\\s*${DEC}\\b`, "g"));
  let chosen = values.find((x) => !x.stale);
  if (values.filter((x) => !x.stale).length > 1 && to) {
    const lastTo = values.filter((x) => !x.stale).find((x) => to.some((s) => s.endsWith(String(x.v)) || s.endsWith(x.v.toFixed(1))));
    if (lastTo) chosen = lastTo;
  }
  if (chosen) facts.push({ field: "cgpa", value: chosen.v });

  // Active backlogs count
  const cleared = /\b(?:cleared|passed|resolved)\s+(?:all\s+)?(?:(?:his|her|their|the)\s+)?(?:active\s+)?backlogs?\b|\ball\s+backlogs?\s+(?:have been\s+|were\s+|are\s+)?cleared\b|\bbacklog[- ]free\b/;
  let bl: number | null = null;
  const blCandidates: { n: number; stale: boolean }[] = [];
  for (const m of t.matchAll(
    new RegExp(`\\b${NUM}\\s+(?:active\\s+|pending\\s+|current\\s+|outstanding\\s+|live\\s+|open\\s+|uncleared\\s+)?backlogs?\\b`, "g"),
  )) {
    const before = t.slice(Math.max(0, (m.index ?? 0) - 25), m.index ?? 0);
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 20);
    if (/\b(cleared|past|previous|history|historical)\b/.test(m[0] + after.slice(0, 10)) && !/active/.test(m[0])) continue;
    blCandidates.push({ n: toNum(m[1]), stale: isStaleNumber(t, m.index ?? 0) || /\b(not|never)\s*$/.test(before) });
  }
  for (const m of t.matchAll(
    new RegExp(`\\b(?:active\\s+)?backlogs?\\s*(?:count)?\\s*(?:is|are|of|stands at|:|=|now|to)\\s*${NUM}\\b`, "g"),
  )) {
    blCandidates.push({ n: toNum(m[1]), stale: isStaleNumber(t, m.index ?? 0) });
  }
  const fresh = blCandidates.filter((c) => !c.stale && Number.isFinite(c.n));
  if (fresh.length) bl = fresh[fresh.length > 1 && /\bto\b/.test(t) ? fresh.length - 1 : 0].n;
  else if (cleared.test(t)) bl = 0;
  if (bl !== null) facts.push({ field: "active_backlogs", value: bl });

  return facts;
}

/* ---------- names ---------- */

function namesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b([A-Z][a-z][a-zA-Z'-]*)\b/g)) {
    const w = m[1].toLowerCase().replace(/'s$/, "");
    if (!STOP.has(w)) out.push(w);
  }
  return out;
}

function policyDrive(text: string, qDrive: string | null): string | null {
  if (qDrive && new RegExp(`\\b${qDrive.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) return qDrive;
  const m =
    text.match(
      /\b([A-Z][\w&.-]*)(?:'s)?\s+(?:campus\s+)?(?:requires?|drive|placement|recruitment|eligibility|criteria|hiring|policy|cut-?off|mandates?|expects?|needs?|asks)\b/,
    ) ?? text.match(/\b(?:for|by|at)\s+(?:the\s+)?([A-Z][\w&.-]*)\s+(?:drive|placement|recruitment|role|hiring)\b/);
  if (m && !STOP.has(m[1].toLowerCase())) return m[1].toLowerCase();
  return null;
}

/* ---------- per-record ---------- */

export function extractRecord(doc: Doc, student: string | null, qDrive: string | null, knownIds: string[]): ExtractedRecord {
  const text = doc.text;
  const label = labelOf(doc);
  const all = `${label} ${text}`;

  // Authority: the label decides first, then the body.
  let authority: "official" | "unofficial" = "official";
  if (OFFICIAL.test(label) && !UNOFFICIAL.test(label)) authority = "official";
  else if (UNOFFICIAL.test(label)) authority = "unofficial";
  else if (UNOFFICIAL.test(text) && !/^\s*official\b/i.test(text)) authority = "unofficial";

  const names = namesIn(text);
  const mentionsStudent = student ? names.includes(student) || new RegExp(`\\b${student}\\b`, "i").test(text) : false;
  const otherPeople = names.filter((n) => n !== student && n !== qDrive);

  const rules = policyRules(text);
  const facts = studentFacts(text);

  // Kind
  let kind: RecordKind = "other";
  const looksPolicy = POLICY_MARK.test(all) && rules.length > 0 && !(mentionsStudent && facts.length > 0);
  if (authority === "unofficial") kind = "message";
  else if (looksPolicy) kind = "policy";
  else if (facts.length > 0) kind = CORRECTION_MARK.test(all) ? "correction" : "student_fact";
  else if (rules.length > 0) kind = "policy";

  // Status (policies only matter)
  let status: ExtractedRecord["status"] = "unspecified";
  const finalFirst = /^\s*\[?\s*(final|approved|revised|updated|amended)\b/i.test(text) || /\b(final|approved|revised|updated|amended)\b/i.test(label);
  const draftFirst = /^\s*\[?\s*(draft|proposed|tentative|provisional)\b/i.test(text) || DRAFT_MARK.test(label);
  if (finalFirst && !/\bnot final\b/i.test(all)) status = "final";
  else if (draftFirst) status = "draft";
  else if (DRAFT_MARK.test(text) && !/\b(replac\w*|supersed\w*|overrid\w*)\s+(?:the\s+)?(?:earlier\s+|previous\s+|old\s+)?draft/i.test(text)) status = "draft";
  else if (FINAL_MARK.test(text)) status = "final";

  // Explicit references to other records
  const refs: string[] = [];
  if (kind === "correction" || kind === "policy" || CORRECTION_MARK.test(all)) {
    for (const id of knownIds) {
      if (id === doc.id) continue;
      const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?<![\\w-])${esc}(?![\\w-])`).test(text)) refs.push(id);
    }
  }

  // Subject
  let subject: string | null = null;
  if (mentionsStudent) subject = student;
  else if (kind !== "policy" && otherPeople.length > 0 && student) {
    const drivey = policyDrive(text, qDrive);
    const people = otherPeople.filter((n) => n !== drivey);
    subject = people.length ? people[0] : null;
  }

  return {
    id: doc.id,
    index: doc.index,
    kind,
    drive: kind === "policy" || kind === "message" ? policyDrive(text, qDrive) : null,
    status: kind === "policy" ? status : "unspecified",
    authority,
    subject,
    rules: kind === "policy" || (kind === "message" && POLICY_MARK.test(text) && !mentionsStudent) ? rules : [],
    facts: kind === "policy" ? [] : facts,
    refs,
    date: parseDate(text, doc.hints),
  };
}

export function extractRules(parsed: ParsedCase): Extraction {
  const { student, drive } = questionTargets(parsed.question);
  const ids = parsed.documents.map((d) => d.id);
  return {
    student,
    drive,
    records: parsed.documents.map((d) => extractRecord(d, student, drive, ids)),
    source: "rules",
    notes: [],
  };
}

/** Extraction entry point. Phase 1: rules only. The model path arrives in Phase 3. */
export async function extract(parsed: ParsedCase): Promise<Extraction> {
  return extractRules(parsed);
}
