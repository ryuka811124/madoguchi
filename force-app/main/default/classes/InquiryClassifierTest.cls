/**
 * Trains the classifier on the shared fixtures (static resource ClassifierFixtures, also
 * used by the stand-in's tests) and checks the labelled inquiries.
 */
@IsTest
private class InquiryClassifierTest {
    private static Map<String, Object> fixtures() {
        StaticResource sr = [SELECT Body FROM StaticResource WHERE Name = 'ClassifierFixtures' LIMIT 1];
        return (Map<String, Object>) JSON.deserializeUntyped(sr.Body.toString());
    }

    private static List<String> categories(Map<String, Object> f) {
        List<String> out = new List<String>();
        for (Object o : (List<Object>) f.get('categories')) {
            out.add((String) o);
        }
        return out;
    }

    private static InquiryClassifier trained(Map<String, Object> f) {
        List<String> cats = categories(f);
        ClassifierModel.Counter counter = new ClassifierModel.Counter(cats);
        for (Object o : (List<Object>) f.get('training')) {
            Map<String, Object> doc = (Map<String, Object>) o;
            counter.add((String) doc.get('text'), (String) doc.get('category'));
        }
        return new InquiryClassifier(counter.build(cats), InquiryClassifier.loadRules(), cats);
    }

    @IsTest
    static void classifiesTheLabelledInquiries() {
        Map<String, Object> f = fixtures();
        InquiryClassifier clf = trained(f);
        for (Object o : (List<Object>) f.get('cases')) {
            Map<String, Object> c = (Map<String, Object>) o;
            InquiryClassifier.Result r = clf.classify((String) c.get('subject'), (String) c.get('description'));
            Assert.areEqual((String) c.get('category'), r.category, (String) c.get('subject'));
            Assert.areEqual('Model', r.method);
            Assert.areEqual(3, r.ranking.size());
            Assert.areEqual(r.confidence, r.ranking[0].probability);
        }
    }

    @IsTest
    static void normalisesAndSplitsText() {
        Assert.areEqual(InquiryClassifier.normalize('rv-20 abc!'), InquiryClassifier.normalize('ＲＶ－２０ ＡＢＣ！'));
        Assert.areEqual('電源が入らない', InquiryClassifier.normalize('電源が、入らない。'));
        Assert.areEqual(new List<String>{ '電源', '源が' }, InquiryClassifier.bigrams('電源が'));
        Assert.areEqual(new List<String>{ 'a' }, InquiryClassifier.bigrams('a'));
    }

    @IsTest
    static void usesRulesWithoutAModel() {
        InquiryClassifier clf = new InquiryClassifier(null, InquiryClassifier.loadRules(), InquiryClassifier.categoryValues());
        InquiryClassifier.Result r = clf.classify('請求について', '二重に請求されています');
        Assert.areEqual('Rules', r.method);
        Assert.areEqual('Billing', r.category);

        InquiryClassifier.Result none = new InquiryClassifier(null, new List<InquiryClassifier.Rule>(), InquiryClassifier.categoryValues())
            .classify('こんにちは', '');
        Assert.areEqual('None', none.method);
        Assert.isNull(none.category);
    }

    @IsTest
    static void scoresSentimentAndUrgency() {
        InquiryClassifier clf = trained(fixtures());
        Assert.isTrue(clf.classify('最悪の対応', '二度と利用しません。本当にひどい。').sentiment <= -0.5);
        Assert.isTrue(clf.classify('電子レンジから煙', '使用中に煙が出て焦げたにおいがします。').urgent);
    }

    @IsTest
    static void softmaxAndJaccard() {
        List<InquiryClassifier.Score> s = InquiryClassifier.softmax(new Map<String, Double>{ 'a' => 2, 'b' => 1, 'c' => 0 }, new List<String>{ 'a', 'b', 'c' });
        Assert.areEqual('a', s[0].category);
        Assert.isTrue(s[0].probability > s[1].probability);
        Assert.areEqual(0.333, InquiryClassifier.round(InquiryClassifier.jaccard(new List<String>{ 'x', 'y' }, new List<String>{ 'y', 'z' }), 3));
    }
}
