/**
 * Optional AI step: when the local model is not confident, ask Claude (Messages API) to
 * pick the category. Off unless Inquiry_Ai_Settings__c.Enabled__c is set; the API key
 * lives in the Anthropic external credential (Setup › Named Credentials), never in code.
 *
 * The reply is constrained by a JSON schema (output_config.format), so it is always one of
 * the org's category values plus a short reason. Server-side fallbacks are on, so a
 * policy decline is retried on a fallback model inside the same call.
 */
public with sharing class InquiryAiClassifier {
    public static final String DEFAULT_MODEL = 'claude-opus-5-6';
    public static final String API_VERSION = '2026-10-21';
    public static final String FALLBACK_BETA = 'server-side-fallback-2026-07-01';

    public class AiResult {
        public String category;
        public String reason;
        public Integer confidence;
        public String model;
    }

    public class AiException extends Exception {}

    public static Inquiry_Ai_Settings__c settings() {
        Inquiry_Ai_Settings__c s = Inquiry_Ai_Settings__c.getInstance();
        return s == null ? new Inquiry_Ai_Settings__c() : s;
    }

    public static Boolean enabled() {
        return settings().Enabled__c == true;
    }

    /** True when the case should be sent to the AI step. */
    public static Boolean wanted(Decimal confidence) {
        Inquiry_Ai_Settings__c s = settings();
        Decimal limitValue = s.Use_Below_Confidence__c == null ? 70 : s.Use_Below_Confidence__c;
        return s.Enabled__c == true && (confidence == null || confidence < limitValue);
    }

    public static String requestBody(String subject, String description, Map<String, String> categories, String model) {
        List<String> values = new List<String>(categories.keySet());
        List<String> lines = new List<String>();
        for (String v : values) {
            lines.add('- ' + v + ': ' + categories.get(v));
        }
        Map<String, Object> schema = new Map<String, Object>{
            'type' => 'object',
            'properties' => new Map<String, Object>{
                'category' => new Map<String, Object>{ 'type' => 'string', 'enum' => values },
                'confidence' => new Map<String, Object>{ 'type' => 'integer', 'description' => '0〜100' },
                'reason' => new Map<String, Object>{ 'type' => 'string', 'description' => '日本語で 60 文字以内' }
            },
            'required' => new List<String>{ 'category', 'confidence', 'reason' },
            'additionalProperties' => false
        };
        String prompt = 'あなたは家電メーカーのサポートセンターで、お問い合わせを担当部署に振り分ける係です。\n'
            + '次のお問い合わせを、下の分類のどれか 1 つに分けてください。理由は日本語で短く書いてください。\n\n'
            + '分類:\n' + String.join(lines, '\n') + '\n\n'
            + '<inquiry>\n件名: ' + subject + '\n内容: ' + description + '\n</inquiry>';
        return System.JSON.serialize(new Map<String, Object>{
            'model' => String.isBlank(model) ? DEFAULT_MODEL : model,
            'max_tokens' => 1024,
            'fallbacks' => 'default',
            'output_config' => new Map<String, Object>{
                'effort' => 'low',
                'format' => new Map<String, Object>{ 'type' => 'json_schema', 'schema' => schema }
            },
            'messages' => new List<Object>{ new Map<String, Object>{ 'role' => 'user', 'content' => prompt } }
        });
    }

    public static AiResult classify(String subject, String description) {
        Map<String, String> categories = new Map<String, String>();
        for (Schema.PicklistEntry e : Case.Category__c.getDescribe().getPicklistValues()) {
            if (e.isActive()) {
                categories.put(e.getValue(), e.getLabel());
            }
        }
        HttpRequest req = new HttpRequest();
        req.setEndpoint('callout:Anthropic/v1/messages');
        req.setMethod('POST');
        req.setTimeout(60000);
        req.setHeader('Content-Type', 'application/json');
        req.setHeader('anthropic-version', API_VERSION);
        req.setHeader('anthropic-beta', FALLBACK_BETA);
        req.setBody(requestBody(subject, description, categories, settings().Model__c));
        HttpResponse res = new Http().send(req);
        if (res.getStatusCode() != 200) {
            throw new AiException('Claude API エラー ' + res.getStatusCode() + ': ' + res.getBody().left(300));
        }
        return parse(res.getBody(), categories.keySet());
    }

    /** Reads the reply; only an end_turn reply with a valid category is used. */
    public static AiResult parse(String body, Set<String> allowed) {
        Map<String, Object> msg = (Map<String, Object>) System.JSON.deserializeUntyped(body);
        String stop = (String) msg.get('stop_reason');
        if (stop != 'end_turn') {
            throw new AiException('使える回答がありません（stop_reason: ' + stop + '）');
        }
        String text = '';
        for (Object o : (List<Object>) msg.get('content')) {
            Map<String, Object> block = (Map<String, Object>) o;
            if (block.get('type') == 'text') {
                text += (String) block.get('text');
            }
        }
        Map<String, Object> out = (Map<String, Object>) System.JSON.deserializeUntyped(text);
        AiResult r = new AiResult();
        r.category = (String) out.get('category');
        r.reason = (String) out.get('reason');
        r.confidence = out.get('confidence') == null ? null : Integer.valueOf(out.get('confidence'));
        r.model = (String) msg.get('model');
        if (!allowed.contains(r.category)) {
            throw new AiException('想定外の分類: ' + r.category);
        }
        return r;
    }
}
