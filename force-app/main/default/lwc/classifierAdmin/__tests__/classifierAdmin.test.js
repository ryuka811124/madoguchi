import { createElement } from 'lwc';
import ClassifierAdmin from 'c/classifierAdmin';
import getSetup from '@salesforce/apex/ClassifierAdminController.getSetup';
import retrain from '@salesforce/apex/ClassifierAdminController.retrain';

jest.mock('@salesforce/apex/ClassifierAdminController.getSetup', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/ClassifierAdminController.retrain', () => ({ default: jest.fn() }), { virtual: true });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const V1 = { id: 'a021', name: '分類モデル 2026-12-29 02:00', trainedCases: 330, trainedAt: '2026-12-28T17:00:00.000Z', accuracy: 93.9, active: true };
const V2 = { id: 'a022', name: '分類モデル 2026-12-30 10:12', trainedCases: 342, trainedAt: '2026-12-30T01:12:00.000Z', accuracy: 94.2, active: true };
const setup = (models, extra = {}) => ({
    models,
    rules: [
        { name: 'Rule_001', keyword: '電源が入', signal: 'Category', category: 'Product_Defect', categoryLabel: '製品の不具合', weight: 1.5 },
        { name: 'Rule_030', keyword: '最悪', signal: 'Sentiment', category: null, categoryLabel: '', weight: -1 }
    ],
    routes: [{ category: 'Product_Defect', categoryLabel: '製品の不具合', queue: 'Technical_Support', queueLabel: '技術サポート', skill: 'Product_Support', threshold: 70 }],
    corrections: 1,
    newTrainingCases: 12,
    canRetrain: true,
    aiEnabled: false,
    aiModel: 'claude-opus-5-6',
    ...extra
});

describe('c-classifier-admin', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('shows the active model, routing and keyword rules', async () => {
        getSetup.mockResolvedValue(setup([V1]));
        const el = createElement('c-classifier-admin', { is: ClassifierAdmin });
        document.body.appendChild(el);
        await flush();
        const root = el.shadowRoot;
        expect(root.querySelector('[data-id="active-name"]').textContent).toBe(V1.name);
        expect(root.querySelector('[data-id="accuracy"]').textContent).toBe('93.9%');
        expect(root.querySelector('[data-id="backlog"]').textContent).toBe('12');
        expect(root.textContent).toContain('技術サポート');
        expect(root.textContent).toContain('電源が入 → 製品の不具合');
        expect(root.textContent).toContain('-1');
    });

    it('retrains and waits for the new model to become active', async () => {
        getSetup.mockResolvedValueOnce(setup([V1])).mockResolvedValue(setup([V2, { ...V1, active: false }], { newTrainingCases: 0 }));
        retrain.mockResolvedValue('7075g000000001AAA');
        const el = createElement('c-classifier-admin', { is: ClassifierAdmin });
        document.body.appendChild(el);
        await flush();
        const toast = jest.fn();
        el.addEventListener('lightning__showtoast', toast);

        el.shadowRoot.querySelector('[data-id="retrain"]').click();
        await flush();
        await flush();

        expect(retrain).toHaveBeenCalled();
        expect(el.shadowRoot.querySelector('[data-id="active-name"]').textContent).toBe(V2.name);
        expect(toast.mock.calls[0][0].detail.message).toContain('学習 342 件');
    });

    it('disables retraining without the Madoguchi_Manage_Classifier permission', async () => {
        getSetup.mockResolvedValue(setup([V1], { canRetrain: false }));
        const el = createElement('c-classifier-admin', { is: ClassifierAdmin });
        document.body.appendChild(el);
        await flush();
        expect(el.shadowRoot.querySelector('[data-id="retrain"]').disabled).toBe(true);
    });
});
