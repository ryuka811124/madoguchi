@IsTest
private class InquiryRestResourceTest {
    private static void request(String method, String uri, String body) {
        RestRequest req = new RestRequest();
        req.httpMethod = method;
        req.requestURI = uri;
        if (body != null) {
            req.requestBody = Blob.valueOf(body);
        }
        RestContext.request = req;
        RestContext.response = new RestResponse();
    }

    @IsTest
    static void createsACaseAndReportsItsStatus() {
        request('POST', '/services/apexrest/inquiries', JSON.serialize(new Map<String, String>{
            'name' => '高橋 誠', 'email' => 'makoto@mail.example', 'orderNumber' => 'A-51172',
            'subject' => '同じ注文で二重に請求されています', 'description' => 'クレジットカードの請求が2回計上されています。返金をお願いします。'
        }));
        InquiryRestResource.create();
        Assert.areEqual(201, RestContext.response.statusCode);
        Map<String, Object> created = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        Assert.areEqual('Billing', created.get('category'));

        request('GET', '/services/apexrest/inquiries/' + created.get('caseNumber'), null);
        InquiryRestResource.status();
        Assert.areEqual(200, RestContext.response.statusCode);
        Map<String, Object> status = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        Assert.isNotNull(status.get('serviceLevel'));
    }

    @IsTest
    static void rejectsBadRequests() {
        request('POST', '/services/apexrest/inquiries', '{"subject": "件名だけ"}');
        InquiryRestResource.create();
        Assert.areEqual(400, RestContext.response.statusCode);
        Assert.isTrue(RestContext.response.responseBody.toString().contains('REQUIRED_FIELD_MISSING'));

        request('POST', '/services/apexrest/inquiries', 'not json');
        InquiryRestResource.create();
        Assert.areEqual(400, RestContext.response.statusCode);

        request('GET', '/services/apexrest/inquiries/99999999', null);
        InquiryRestResource.status();
        Assert.areEqual(404, RestContext.response.statusCode);
    }
}
