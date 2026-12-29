# Madoguchi（窓口）: customer inquiry and complaint management

A Japanese-language support centre for a consumer-electronics maker, built as a Salesforce
Service Cloud project: inquiry intake from a support site and a REST API, automatic
classification and assignment, response history, SLA monitoring with escalation,
a knowledge base, CSAT surveys, and dashboards for agents and supervisors.

All the data is fictional. "サンプル家電株式会社", its products and every person in it are made up.

**Not deployed.** The `force-app` folder is an ordinary SFDX project (API 65.0), but it has not
been deployed to a Salesforce org. To show it working without an org, the repository also contains
a small local *stand-in org* (`standin/`): a Node.js server that reads the same metadata
(objects, picklists, queues, skills, entitlement process, flows, reports, dashboards, list views,
Lightning page, permission sets) and runs TypeScript mirrors of the Apex classes. The LWC
components in `force-app` are compiled unchanged and run in it. It listens on `localhost` only.

## What it does

| Area | What happens |
|---|---|
| Intake | Customers write in from the support site (`inquiryForm` LWC). Matching knowledge articles appear while they type. Partner systems use `POST /services/apexrest/inquiries` with an OAuth client-credentials token. Phone and email cases are entered in the console. |
| Classification | `InquiryClassifier` (Apex): a character-bigram naive Bayes model trained on closed cases, plus keyword rules in custom metadata (`Classification_Rule__mdt`). It returns the category, the top three with probabilities, the words that decided it, a sentiment score and an urgency flag. Low-confidence cases go to a triage queue. |
| Learning | Agents confirm or correct the category on the case. Supervisors retrain the model from closed cases (`ClassifierTrainingBatch`) on the 分類モデル page, which shows model history, hold-out accuracy, corrections and rules. |
| AI (optional, off) | `InquiryAiClassifier` asks Claude (`claude-opus-5-6`) to pick a category from the org's picklist with a JSON schema, only when the model's confidence is low. It runs as a Queueable through the `Anthropic` named credential. Only a finished (`end_turn`) answer is used. |
| Assignment | `Case_Intake_Routing` (record-triggered flow) calls `RouteCaseAction`. `AgentRecommender` picks an Omni-Channel agent who is 対応可能 and has the category's skill: lowest workload first, then higher skill level. Angry complaints need the complaint-handling skill and get High priority. Otherwise the case waits in the category's queue. |
| Response history | `caseTimeline`: customer messages, email replies, call logs, internal notes and field changes in one list. A knowledge article can be inserted into a reply through a Lightning Message Service channel. |
| SLA | An entitlement process with first-response and resolution milestones per priority (High 30 min / 8 h, Medium 2 h / 24 h, Low 8 h / 72 h). `caseServiceLevel` counts down live. `SlaMonitorJob` (scheduled) marks warnings and violations. |
| Escalation | `Case_Sla_Escalation` flow: a violation escalates the case to the owner's manager (level 1), then to the お客様相談室 queue (level 2), with bell notifications. Agents can also escalate by hand. |
| Knowledge | 22 articles with categories; suggested on the case and on the support site. |
| CSAT | Closing a case sends a one-time survey link (`Case_Closed_Survey` flow). The answer is copied to the case, and a score of 2 or less alerts the supervisor (`Survey_Answered` flow). Customers check progress on the status page. |
| Dashboards | 担当者ダッシュボード (running user) and 責任者ダッシュボード: 17 reports, as metrics, bar charts, a donut and gauges. Five list views. |
| Access | Permission sets for agents, supervisors and the site guest user. Retraining needs the `Madoguchi_Manage_Classifier` custom permission. |

## Stack

Salesforce metadata (SFDX, API 65.0): Apex, LWC, Flow, custom objects and metadata, reports and
dashboards, Omni-Channel, entitlements, Lightning Message Service, SLDS.
Stand-in org: Node.js 24 (`node:sqlite`), TypeScript, Rollup with `@lwc/rollup-plugin`.
Optional AI: the Anthropic TypeScript SDK and the Claude API.
Tests: Jest (`sfdx-lwc-jest`), Vitest, Playwright, apex-ls for Apex, ESLint.

## Run it

Needs Node.js 24 and, for the browser tests, Google Chrome.

```bash
npm install --legacy-peer-deps
npm run org:seed        # fictional data into var/org.db (wipes it first)
npm run org:start       # http://localhost:8008/login  and  http://localhost:8008/s
```

Every user's password is `madoguchi-demo`:

| User | Role |
|---|---|
| `sato@madoguchi.example` | 佐藤 健, agent (product support) |
| `kato@madoguchi.example` | 加藤 大輔, agent (billing) |
| `hayashi@madoguchi.example` | 林 由美, supervisor (お客様相談室) |

The seed creates one open complaint that passes its first-response target 14 minutes later,
so the warning, the violation and the escalation can be watched (`ESCALATE_IN_MIN` changes that).

The REST API, with the client id and secret that the seed writes to `var/connected-app.json`
(needs `jq`):

```bash
APP=var/connected-app.json
TOKEN=$(curl -s localhost:8008/services/oauth2/token -d grant_type=client_credentials \
  -d client_id=$(jq -r .client_id $APP) -d client_secret=$(jq -r .client_secret $APP) | jq -r .access_token)
curl -s localhost:8008/services/apexrest/inquiries -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d @scripts/sample-inquiry.json | jq
```

### Optional: Claude classification

Off by default. To try it in the stand-in:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
MADOGUCHI_AI=on npm run org:seed && npm run org:start
```

Inquiries the model is unsure about (below 70% confidence) are then sent to Claude.
Claude Opus 5.6 requires an organization with 30-day data retention; under zero data
retention, set the model to `claude-opus-5-5` in AI 分類の設定 (`Inquiry_Ai_Settings__c.Model__c`).
In a real org, the `Anthropic` external credential holds the API key and the custom setting turns it on.

## Checks

```bash
npm run lint         # ESLint (LWC rules)
npm run typecheck    # TypeScript (stand-in and tests)
npm run check:apex   # apex-ls: all Apex classes, tests and the trigger
npm run test:lwc     # Jest: 9 suites, 29 tests
npm test             # Vitest: classifier and service tests against the stand-in, 26 tests
npm run e2e          # Playwright: 5 browser tests on a separate database and port 8018
```

The Apex test classes (`*Test.cls`) are checked by apex-ls for syntax and types. They have not been
run, because running them needs an org.

## Deploy to an org

With a free Developer Edition org and the Salesforce CLI:

```bash
sf org login web --alias madoguchi
sf project deploy start --target-org madoguchi --test-level RunLocalTests
```

Service Cloud features (Omni-Channel, entitlements, Knowledge, Experience Cloud for the support site)
have to be enabled in the org first. This has not been tried.

## Layout

```
force-app/main/default/   Salesforce metadata: classes, triggers, lwc, flows, objects, reports, ...
standin/server/           the local stand-in org (HTTP server, data, Apex mirrors, reports)
standin/web/              console and support-site shells; shims for lightning/* modules
standin/test/             Vitest tests
e2e/                      Playwright tests
scripts/check-apex.mjs    runs apex-ls over force-app
```
