/** Mirror of ClassifierModel.cls and ClassifierTrainingBatch.cls. */
import { rt } from "../runtime.ts";
import * as dml from "../dml.ts";
import { InquiryClassifier, train, type Model, type Rule } from "./InquiryClassifier.ts";

export function loadRules(): Rule[] {
  const all = rt.meta.customMetadata.Classification_Rule__mdt ?? {};
  return Object.keys(all)
    .sort()
    .map((k) => ({ keyword: String(all[k].Keyword__c), category: String(all[k].Category__c ?? ""), weight: Number(all[k].Weight__c ?? 0), signal: all[k].Signal__c }));
}

export function active(): Model | null {
  const rows = rt.org.where("Classifier_Model__c", (m) => m.Is_Active__c === true).sort((a, b) => (a.Trained_At__c < b.Trained_At__c ? 1 : -1));
  return rows.length ? (JSON.parse(rows[0].Model_Json__c) as Model) : null;
}

export function forOrg(): InquiryClassifier {
  return new InquiryClassifier(active(), loadRules(), rt.meta.categories());
}

/** The case fields the model reads; other fields may be present. */
type CaseText = { Subject?: string; Description?: string; Category__c?: string; [field: string]: unknown };

const text = (c: CaseText) => `${c.Subject ?? ""} ${c.Description ?? ""}`;

/** ClassifierTrainingBatch: every fifth case is held out for the accuracy, then all cases train the saved model. */
export function trainingBatch(): { id: string; trainedCases: number; accuracy: number | null } {
  const categories = rt.meta.categories();
  const cases = rt.org
    .where("Case", (c) => c.IsClosed && !!c.Category__c)
    .sort((a, b) => (a.ClosedDate === b.ClosedDate ? (a.CaseNumber < b.CaseNumber ? -1 : 1) : a.ClosedDate < b.ClosedDate ? -1 : 1));
  const trainDocs: { text: string; category: string }[] = [];
  const holdout: typeof cases = [];
  cases.forEach((c, i) => {
    if (i % 5 === 4) holdout.push(c);
    else trainDocs.push({ text: text(c), category: c.Category__c });
  });
  const accuracy = holdout.length ? measure(train(trainDocs, categories), holdout, categories) : null;
  const model = train(cases.map((c) => ({ text: text(c), category: c.Category__c })), categories);
  return { id: save(model, accuracy), trainedCases: model.trainedCases, accuracy };
}

export function measure(model: Model, holdout: CaseText[], categories: string[]): number {
  const clf = new InquiryClassifier(model, loadRules(), categories);
  let right = 0;
  for (const c of holdout) if (clf.classify(c.Subject, c.Description).category === c.Category__c) right++;
  return Math.round((right * 100 * 10) / holdout.length) / 10;
}

export function save(model: Model, accuracy: number | null): string {
  const old = rt.org.where("Classifier_Model__c", (m) => m.Is_Active__c === true);
  if (old.length) dml.update("Classifier_Model__c", old.map((o) => ({ Id: o.Id, Is_Active__c: false })));
  const now = rt.now();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`;
  const [row] = dml.insert("Classifier_Model__c", {
    Name: `分類モデル ${stamp}`,
    Model_Json__c: JSON.stringify(model),
    Trained_Cases__c: model.trainedCases,
    Trained_At__c: now.toISOString(),
    Accuracy__c: accuracy,
    Is_Active__c: true,
  });
  return row.Id;
}
