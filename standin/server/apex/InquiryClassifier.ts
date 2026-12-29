/**
 * Mirror of force-app/main/default/classes/InquiryClassifier.cls for the local stand-in org.
 *
 * Multinomial naive Bayes over character bigrams (works for Japanese without a
 * morphological analyser), trained on closed cases, plus keyword rules from
 * Classification_Rule__mdt. Every step is written so the Apex class can do exactly
 * the same arithmetic; both are checked against
 * force-app/main/default/staticresources/ClassifierFixtures.json.
 */

export interface Rule {
  keyword: string;
  category: string;
  weight: number;
  signal: "Category" | "Sentiment" | "Urgent";
}

export interface CategoryStats {
  docs: number;
  total: number;
  terms: Record<string, number>;
}

export interface Model {
  version: number;
  trainedCases: number;
  vocabulary: number;
  categories: Record<string, CategoryStats>;
}

export interface Score {
  category: string;
  probability: number;
}

export interface Result {
  category: string | null;
  confidence: number; // 0–100, one decimal
  method: "Model" | "Rules" | "None";
  ranking: Score[];
  keywords: string[];
  evidence: string[];
  sentiment: number; // -1 … 1, two decimals
  urgent: boolean;
}

/** Log-space bonus for one point of rule weight. */
export const RULE_BOOST = 0.6;
/** The model's log-likelihood is averaged per bigram and multiplied by this before the softmax, so long texts do not saturate. */
export const SCALE = 4;
/** Terms seen fewer times than this across all training cases are dropped from the model. */
export const MIN_TERM_COUNT = 2;

const DROP = new Set(Array.from(" \t\r\n\u3000、。・，．！？!?「」『』（）()[]【】…〜~:：;；/／\"'’“”,.-_=+*#&%$@^|<>"));

/** Lower-case, fold full-width ASCII to half-width, drop spaces and punctuation. */
export function normalize(text: string | null | undefined): string {
  if (!text) return "";
  const out: number[] = [];
  const lower = text.toLowerCase();
  for (let i = 0; i < lower.length; i++) {
    let c = lower.charCodeAt(i);
    if (c >= 0xff01 && c <= 0xff5e) c -= 0xfee0; // Ａ→a, １→1, ！→!
    const ch = String.fromCharCode(c).toLowerCase();
    if (DROP.has(ch)) continue;
    out.push(ch.charCodeAt(0));
  }
  return String.fromCharCode(...out);
}

/** Character bigrams of an already normalised string (a single character gives itself). */
export function bigrams(s: string): string[] {
  if (s.length === 0) return [];
  if (s.length === 1) return [s];
  const grams: string[] = [];
  for (let i = 0; i < s.length - 1; i++) grams.push(s.substring(i, i + 2));
  return grams;
}

export function tokens(subject: string | null | undefined, description: string | null | undefined): string[] {
  return bigrams(normalize(`${subject ?? ""} ${description ?? ""}`));
}

/** Train from labelled documents. Categories are kept in the order given. */
export function train(docs: { text: string; category: string }[], categories: string[]): Model {
  const raw: Record<string, Record<string, number>> = {};
  const docCount: Record<string, number> = {};
  const overall: Record<string, number> = {};
  for (const c of categories) {
    raw[c] = {};
    docCount[c] = 0;
  }
  for (const d of docs) {
    if (!(d.category in raw)) continue;
    docCount[d.category]++;
    for (const t of bigrams(normalize(d.text))) {
      raw[d.category][t] = (raw[d.category][t] ?? 0) + 1;
      overall[t] = (overall[t] ?? 0) + 1;
    }
  }
  const keep = new Set(Object.keys(overall).filter((t) => overall[t] >= MIN_TERM_COUNT));
  const model: Model = { version: 1, trainedCases: 0, vocabulary: keep.size, categories: {} };
  for (const c of categories) {
    const terms: Record<string, number> = {};
    let total = 0;
    for (const t of Object.keys(raw[c]).sort()) {
      if (!keep.has(t)) continue;
      terms[t] = raw[c][t];
      total += raw[c][t];
    }
    model.categories[c] = { docs: docCount[c], total, terms };
    model.trainedCases += docCount[c];
  }
  return model;
}

const round = (n: number, places: number) => {
  const f = Math.pow(10, places);
  return Math.round(n * f) / f;
};

export class InquiryClassifier {
  constructor(
    private readonly model: Model | null,
    private readonly rules: Rule[],
    private readonly categories: string[],
  ) {}

  classify(subject: string | null | undefined, description: string | null | undefined): Result {
    const text = normalize(`${subject ?? ""} ${description ?? ""}`);
    const toks = bigrams(text);

    // ---- sentiment and urgency from the rules (independent of the category)
    let sentiment = 0;
    let urgent = false;
    const keywords: string[] = [];
    const boost: Record<string, number> = {};
    for (const r of this.rules) {
      const k = normalize(r.keyword);
      if (!k || !text.includes(k)) continue;
      if (r.signal === "Sentiment") sentiment += r.weight;
      else if (r.signal === "Urgent") urgent = true;
      else if (r.category) {
        boost[r.category] = (boost[r.category] ?? 0) + r.weight;
        keywords.push(r.keyword);
      }
    }
    sentiment = round(Math.max(-1, Math.min(1, sentiment)), 2);

    // ---- category scores in log space
    const scores: Record<string, number> = {};
    let method: Result["method"] = "None";
    const m = this.model;
    if (m && m.trainedCases > 0) {
      method = "Model";
      for (const c of this.categories) {
        const st = m.categories[c];
        if (!st) continue;
        const denom = st.total + m.vocabulary;
        let s = Math.log((st.docs + 1) / (m.trainedCases + this.categories.length));
        for (const t of toks) {
          if (!this.known(t)) continue;
          s += Math.log(((st.terms[t] ?? 0) + 1) / denom);
        }
        scores[c] = (s / Math.max(1, toks.length)) * SCALE + (boost[c] ?? 0) * RULE_BOOST;
      }
    } else if (Object.keys(boost).length > 0) {
      method = "Rules";
      for (const c of this.categories) scores[c] = (boost[c] ?? 0) * RULE_BOOST;
    }

    const ranking = softmax(scores, this.categories);
    const top = ranking[0];
    const result: Result = {
      category: method === "None" ? null : top.category,
      confidence: method === "None" ? 0 : round(top.probability * 100, 1),
      method,
      ranking: ranking.slice(0, 3).map((r) => ({ category: r.category, probability: round(r.probability * 100, 1) })),
      keywords,
      evidence: method === "Model" && ranking.length > 1 ? this.evidence(toks, top.category, ranking[1].category) : [],
      sentiment,
      urgent,
    };
    return result;
  }

  private known(t: string): boolean {
    for (const c of this.categories) if (this.model!.categories[c]?.terms[t] !== undefined) return true;
    return false;
  }

  /** Up to five distinct bigrams that pull most towards the winner and away from the runner-up. */
  private evidence(toks: string[], winner: string, second: string): string[] {
    const m = this.model!;
    const w = m.categories[winner];
    const s = m.categories[second];
    const seen = new Set<string>();
    const contrib: { t: string; v: number }[] = [];
    for (const t of toks) {
      if (seen.has(t) || !this.known(t) || !isContentGram(t)) continue;
      seen.add(t);
      const v = Math.log(((w.terms[t] ?? 0) + 1) / (w.total + m.vocabulary)) - Math.log(((s.terms[t] ?? 0) + 1) / (s.total + m.vocabulary));
      if (v > 0) contrib.push({ t, v });
    }
    contrib.sort((a, b) => (b.v !== a.v ? b.v - a.v : a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    return contrib.slice(0, 5).map((c) => c.t);
  }
}

/** A bigram worth showing as evidence: every character is a kanji or katakana (not "して", "源が", "45"). */
export function isContentGram(t: string): boolean {
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    const kanji = c >= 0x4e00 && c <= 0x9fff;
    const katakana = c >= 0x30a1 && c <= 0x30fc;
    if (!kanji && !katakana) return false;
  }
  return t.length > 0;
}

/** Probabilities in category order, then sorted (highest first, ties by category order). */
export function softmax(scores: Record<string, number>, categories: string[]): Score[] {
  const present = categories.filter((c) => c in scores);
  if (present.length === 0) return categories.map((c) => ({ category: c, probability: 0 }));
  let max = -Infinity;
  for (const c of present) max = Math.max(max, scores[c]);
  let sum = 0;
  const exp: Record<string, number> = {};
  for (const c of present) {
    exp[c] = Math.exp(scores[c] - max);
    sum += exp[c];
  }
  const list = present.map((c, i) => ({ category: c, probability: exp[c] / sum, i }));
  list.sort((a, b) => (b.probability !== a.probability ? b.probability - a.probability : a.i - b.i));
  return list.map(({ category, probability }) => ({ category, probability }));
}

/** Jaccard similarity of two token sets (used for similar past cases and knowledge suggestions). */
export function jaccard(a: string[], b: string[]): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}
