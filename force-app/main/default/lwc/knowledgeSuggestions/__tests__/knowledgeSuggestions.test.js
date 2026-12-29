import { createElement } from 'lwc';
import KnowledgeSuggestions from 'c/knowledgeSuggestions';
import getSuggestedArticles from '@salesforce/apex/CaseConsoleController.getSuggestedArticles';
import attachArticle from '@salesforce/apex/CaseConsoleController.attachArticle';
import { publish } from 'lightning/messageService';

jest.mock('@salesforce/apex/CaseConsoleController.getSuggestedArticles', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.attachArticle', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/messageChannel/Knowledge_Insert__c', () => ({ default: { channel: 'Knowledge_Insert__c' } }), { virtual: true });

const ARTICLE = { id: 'ka01', knowledgeArticleId: 'kA01', title: 'ロボット掃除機 RV シリーズ：電源が入らない', summary: '電源が入らないときの確認手順', answer: '1. 電源スイッチを確認します。', urlName: 'rv-power', category: 'Product_Defect', score: 38.4, attached: false };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('c-knowledge-suggestions', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('publishes the answer on the Knowledge_Insert channel for this case', async () => {
        getSuggestedArticles.mockResolvedValue([ARTICLE]);
        const el = createElement('c-knowledge-suggestions', { is: KnowledgeSuggestions });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        expect(el.shadowRoot.querySelector('.kn-title').textContent).toBe(ARTICLE.title);
        el.shadowRoot.querySelector('.slds-button_brand').click();
        expect(publish).toHaveBeenCalledWith(undefined, { channel: 'Knowledge_Insert__c' }, { recordId: '500000000000001AAA', title: ARTICLE.title, body: ARTICLE.answer });
    });

    it('attaches an article to the case once', async () => {
        getSuggestedArticles.mockResolvedValue([ARTICLE]);
        attachArticle.mockResolvedValue(null);
        const el = createElement('c-knowledge-suggestions', { is: KnowledgeSuggestions });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        el.shadowRoot.querySelector('.slds-button_neutral').click();
        await flush();
        expect(attachArticle).toHaveBeenCalledWith({ caseId: '500000000000001AAA', knowledgeArticleId: 'kA01' });
        expect(el.shadowRoot.querySelector('.kn-attached').textContent).toBe('添付済み');
    });

    it('says so when nothing matches', async () => {
        getSuggestedArticles.mockResolvedValue([]);
        const el = createElement('c-knowledge-suggestions', { is: KnowledgeSuggestions });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();
        expect(el.shadowRoot.textContent).toContain('一致する記事はありません。');
    });
});
