import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { InquiryClassifier, normalize, bigrams, tokens, train, softmax, jaccard, isContentGram, type Rule } from "../server/apex/InquiryClassifier.ts";
import { metadata } from "../server/metadata.ts";
import { FIXTURE_PATH } from "../server/fixtures.ts";

const fixtures = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
const meta = metadata();
const rules: Rule[] = Object.values(meta.customMetadata.Classification_Rule__mdt).map((r: any) => ({
  keyword: r.Keyword__c, category: r.Category__c || null, weight: Number(r.Weight__c), signal: r.Signal__c,
}));

describe("InquiryClassifier (mirror of InquiryClassifier.cls)", () => {
  const model = train(fixtures.training, fixtures.categories);
  const clf = new InquiryClassifier(model, rules, fixtures.categories);

  it("normalises width and case and drops punctuation", () => {
    expect(normalize("ＲＶ－２０ ＡＢＣ！")).toBe(normalize("rv-20 abc!"));
    expect(normalize("電源が、入らない。")).toBe("電源が入らない");
    expect(normalize(null)).toBe("");
  });

  it("splits text into character bigrams", () => {
    expect(bigrams("電源が")).toEqual(["電源", "源が"]);
    expect(bigrams("a")).toEqual(["a"]);
    expect(tokens("件名", "本文")).toEqual(bigrams(normalize("件名 本文")));
  });

  it("classifies the labelled inquiries shared with the Apex test", () => {
    for (const c of fixtures.cases) {
      const r = clf.classify(c.subject, c.description);
      expect(r.category, c.subject).toBe(c.category);
      expect(r.method).toBe("Model");
      expect(r.ranking[0].category).toBe(c.category);
    }
  });

  it("returns the top three categories, the confidence as the first, and content-word evidence", () => {
    const r = clf.classify("ロボット掃除機の電源が入らない", "充電台に置いてもランプが点きません。");
    expect(r.ranking).toHaveLength(3);
    expect(r.ranking[0].probability).toBe(r.confidence);
    expect(r.ranking[0].probability).toBeGreaterThanOrEqual(r.ranking[1].probability);
    expect(r.ranking.reduce((a, s) => a + s.probability, 0)).toBeLessThanOrEqual(100.1);
    expect(r.keywords).toContain("電源が入");
    for (const e of r.evidence) expect(isContentGram(e)).toBe(true);
  });

  it("scores sentiment and urgency from the keyword rules", () => {
    const angry = clf.classify("最悪の対応", "二度と利用しません。本当にひどい。");
    expect(angry.sentiment).toBeLessThanOrEqual(-0.5);
    const thanks = clf.classify("お礼", "ありがとうございました。");
    expect(thanks.sentiment).toBeGreaterThan(0);
    const smoke = clf.classify("電子レンジから煙", "使用中に煙が出て焦げたにおいがします。");
    expect(smoke.urgent).toBe(true);
  });

  it("falls back to rules without a model, and to none without either", () => {
    const rulesOnly = new InquiryClassifier(null, rules, fixtures.categories).classify("請求について", "二重に請求されています");
    expect(rulesOnly.method).toBe("Rules");
    expect(rulesOnly.category).toBe("Billing");
    const nothing = new InquiryClassifier(null, [], fixtures.categories).classify("こんにちは", "");
    expect(nothing.method).toBe("None");
    expect(nothing.category).toBeNull();
  });

  it("softmax and jaccard behave", () => {
    const s = softmax({ a: 2, b: 1, c: 0 }, ["a", "b", "c"]);
    expect(s[0].category).toBe("a");
    expect(s[0].probability).toBeGreaterThan(s[1].probability);
    expect(jaccard(["x", "y"], ["y", "z"])).toBeCloseTo(1 / 3, 5);
    expect(jaccard([], [])).toBe(0);
  });
});
