import { createElement } from 'lwc';
import CaseClassification from 'c/caseClassification';
import getClassification from '@salesforce/apex/CaseConsoleController.getClassification';
import applyCategory from '@salesforce/apex/CaseConsoleController.applyCategory';

jest.mock('@salesforce/apex/CaseConsoleController.getClassification', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.applyCategory', () => ({ default: jest.fn() }), { virtual: true });

const LABELS = { Product_Defect: '製品の不具合', Order_Delivery: '注文・配送', Membership: '会員・アカウント' };

const classification = (overrides = {}) => ({
    category: null,
    suggestedCategory: 'Order_Delivery',
    confidence: 51.2,
    method: 'Model',
    sentiment: 0,
    inquiryType: 'Inquiry',
    detail: {
        ranking: [
            { category: 'Order_Delivery', probability: 51.2 },
            { category: 'Membership', probability: 31.6 },
            { category: 'Product_Defect', probability: 4.1 }
        ],
        keywords: ['ポイント'],
        evidence: ['注文', 'ポイ'],
        sentiment: 0,
        urgent: false
    },
    recommendation: { queue: 'Triage', agentName: null, reason: '分類が決まらないため、振り分け待ちキューへ', candidates: [] },
    queueLabel: '振り分け待ち',
    similar: [{ id: '500000000000009AAA', caseNumber: '00001201', subject: 'ポイントが付与されない', category: 'Membership', similarity: 41 }],
    ownerName: null,
    categoryLabels: LABELS,
    ...overrides
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('c-case-classification', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('shows an unconfirmed suggestion with its confidence, ranking and evidence', async () => {
        getClassification.mockResolvedValue(classification());
        const el = createElement('c-case-classification', { is: CaseClassification });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        const root = el.shadowRoot;
        expect(root.querySelector('[data-id="category"]').textContent).toBe('注文・配送');
        expect(root.querySelector('[data-id="state"]').textContent).toBe('確信度が低いため、振り分け待ち');
        expect(root.querySelector('[data-id="confidence"]').textContent).toBe('51.2%');
        expect(root.querySelector('[data-id="confidence"]').className).toContain('cls-confidence_error');
        expect(root.querySelectorAll('.cls-ranking__row')).toHaveLength(3);
        expect(root.querySelector('.cls-ranking__pct').textContent).toBe('51.2%');
        expect(root.querySelector('[data-id="keywords"]').textContent).toContain('ポイント');
        expect(root.querySelector('[data-id="queue"]').textContent).toBe('振り分け待ち');
        expect(root.querySelector('.cls-similar').textContent).toContain('00001201');
    });

    it('confirms the category the agent picks and reroutes the case', async () => {
        getClassification.mockResolvedValue(classification());
        applyCategory.mockResolvedValue(classification({ category: 'Membership', method: 'Agent', ownerName: '松本 さくら' }));
        const el = createElement('c-case-classification', { is: CaseClassification });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        const toast = jest.fn();
        el.addEventListener('lightning__showtoast', toast);
        const select = el.shadowRoot.querySelector('[data-id="select"]');
        select.value = 'Membership';
        select.dispatchEvent(new CustomEvent('change'));
        await flush();
        el.shadowRoot.querySelector('[data-id="apply"]').click();
        await flush();

        expect(applyCategory).toHaveBeenCalledWith({ caseId: '500000000000001AAA', category: 'Membership', reroute: true });
        expect(el.shadowRoot.querySelector('[data-id="category"]').textContent).toBe('会員・アカウント');
        expect(el.shadowRoot.querySelector('[data-id="state"]').textContent).toBe('担当者で確定');
        expect(el.shadowRoot.querySelector('[data-id="owner"]').textContent).toBe('松本 さくら');
        expect(toast).toHaveBeenCalled();
        expect(toast.mock.calls[0][0].detail.message).toBe('松本 さくら さんに割り当てました。');
    });

    it('marks a strongly negative complaint', async () => {
        getClassification.mockResolvedValue(classification({ category: 'Order_Delivery', confidence: 92.6, inquiryType: 'Complaint', sentiment: -1 }));
        const el = createElement('c-case-classification', { is: CaseClassification });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        const sentiment = el.shadowRoot.querySelector('[data-id="sentiment"]');
        expect(sentiment.textContent).toBe('強い不満（-1.00）');
        expect(sentiment.className).toContain('cls-sentiment_negative');
    });
});
