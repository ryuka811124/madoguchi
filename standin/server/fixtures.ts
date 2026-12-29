/**
 * Writes force-app/main/default/staticresources/ClassifierFixtures.json: a small training
 * set and labelled inquiries shared by the Apex tests (InquiryClassifierTest) and the
 * stand-in's tests, so both implementations are checked against the same cases.
 *
 *   npx tsx standin/server/fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { META } from "./metadata.ts";
import { CATEGORIES, makeInquiry, rng } from "./seed-data.ts";

export const FIXTURE_PATH = join(META, "staticresources/ClassifierFixtures.json");

const r = rng(7);
const training: { text: string; category: string }[] = [];
for (const category of CATEGORIES) {
  for (let i = 0; i < 25; i++) {
    const inq = makeInquiry(r, category);
    training.push({ text: `${inq.subject} ${inq.description}`, category });
  }
}

const cases = [
  { subject: "ロボット掃除機の電源が入らない", description: "昨日まで使えていたロボット掃除機 RV-20 の電源が入らなくなりました。充電台に置いてもランプが点きません。", category: "Product_Defect" },
  { subject: "注文した冷蔵庫がまだ届きません", description: "注文番号 A-48213 の冷蔵庫が予定日を過ぎても届きません。配送状況を教えてください。", category: "Order_Delivery" },
  { subject: "同じ注文で二重に請求されています", description: "クレジットカードの請求が2回計上されています。返金をお願いします。", category: "Billing" },
  { subject: "炊飯器の予約のやり方", description: "タイマー予約の設定方法を教えてください。", category: "How_To" },
  { subject: "洗濯機の修理をお願いしたい", description: "保証期間内だと思いますが、修理の申し込み方法を知りたいです。", category: "Repair_Warranty" },
  { subject: "会員のパスワードを忘れました", description: "ログインできないのでパスワードを再設定したいです。", category: "Membership" },
];

if (import.meta.main) writeFileSync(FIXTURE_PATH, JSON.stringify({ categories: CATEGORIES, training, cases }, null, 1) + "\n");
if (import.meta.main) console.log(`wrote ${training.length} training documents and ${cases.length} labelled inquiries`);
