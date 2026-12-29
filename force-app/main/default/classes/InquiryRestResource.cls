/**
 * REST API for other systems (for example the online shop) to file inquiries.
 *
 *   POST /services/apexrest/inquiries          create a case; the response has its classification and owner
 *   GET  /services/apexrest/inquiries/00001234 status and service-level milestones of a case
 *
 * Authentication is the org's OAuth (a connected app); the caller needs the API Enabled
 * permission and create access to Case.
 */
@RestResource(urlMapping='/inquiries/*')
global with sharing class InquiryRestResource {
    global class InquiryRequest {
        global String name;
        global String email;
        global String phone;
        global String inquiryType;
        global String channel;
        global String product;
        global String orderNumber;
        global String subject;
        global String description;
    }

    global class InquiryResponse {
        global String id;
        global String caseNumber;
        global String status;
        global String priority;
        global String category;
        global Double confidence;
        global String classifiedBy;
        global String owner;
        global String queue;
        global List<String> keywords;
    }

    @HttpPost
    global static void create() {
        RestResponse res = RestContext.response;
        InquiryRequest body;
        try {
            body = (InquiryRequest) System.JSON.deserialize(RestContext.request.requestBody.toString(), InquiryRequest.class);
        } catch (Exception e) {
            fail(res, 400, 'INVALID_JSON', 'JSON を解析できません');
            return;
        }
        if (body == null || String.isBlank(body.subject) || String.isBlank(body.description) || String.isBlank(body.email)) {
            fail(res, 400, 'REQUIRED_FIELD_MISSING', 'subject・description・email は必須です');
            return;
        }
        Case c = new Case(
            Origin = String.isBlank(body.channel) ? 'API' : body.channel, SuppliedName = body.name, SuppliedEmail = body.email,
            SuppliedPhone = body.phone, Inquiry_Type__c = String.isBlank(body.inquiryType) ? 'Inquiry' : body.inquiryType,
            Product_Name__c = body.product, Order_Number__c = body.orderNumber, Subject = body.subject, Description = body.description
        );
        insert c;
        res.statusCode = 201;
        res.addHeader('Content-Type', 'application/json');
        res.responseBody = Blob.valueOf(System.JSON.serialize(describe(c.Id)));
    }

    @HttpGet
    global static void status() {
        RestResponse res = RestContext.response;
        String caseNumber = RestContext.request.requestURI.substringAfterLast('/');
        List<Case> rows = [SELECT Id FROM Case WHERE CaseNumber = :caseNumber LIMIT 1];
        if (rows.isEmpty()) {
            fail(res, 404, 'NOT_FOUND', 'ケース ' + caseNumber + ' はありません');
            return;
        }
        Map<String, Object> out = (Map<String, Object>) System.JSON.deserializeUntyped(System.JSON.serialize(describe(rows[0].Id)));
        out.put('serviceLevel', CaseConsoleController.getServiceLevel(rows[0].Id));
        res.statusCode = 200;
        res.addHeader('Content-Type', 'application/json');
        res.responseBody = Blob.valueOf(System.JSON.serialize(out));
    }

    public static InquiryResponse describe(Id caseId) {
        Case c = [
            SELECT Id, CaseNumber, Status, Priority, Category__c, Suggested_Category__c, Classification_Confidence__c,
                   Classified_By__c, Classification_Detail__c, Owner.Name, Suggested_Queue__c
            FROM Case WHERE Id = :caseId
        ];
        InquiryResponse r = new InquiryResponse();
        r.id = c.Id;
        r.caseNumber = c.CaseNumber;
        r.status = c.Status;
        r.priority = c.Priority;
        r.category = c.Category__c != null ? c.Category__c : c.Suggested_Category__c;
        r.confidence = c.Classification_Confidence__c;
        r.classifiedBy = c.Classified_By__c;
        r.owner = c.Owner.Name;
        r.queue = c.Suggested_Queue__c;
        r.keywords = String.isBlank(c.Classification_Detail__c) ? new List<String>()
            : ((InquiryClassifier.Result) System.JSON.deserialize(c.Classification_Detail__c, InquiryClassifier.Result.class)).keywords;
        return r;
    }

    private static void fail(RestResponse res, Integer code, String errorCode, String message) {
        res.statusCode = code;
        res.addHeader('Content-Type', 'application/json');
        res.responseBody = Blob.valueOf(System.JSON.serialize(new List<Map<String, String>>{
            new Map<String, String>{ 'errorCode' => errorCode, 'message' => message }
        }));
    }
}
