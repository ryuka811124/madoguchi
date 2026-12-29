import { createElement } from 'lwc';
import InquiryStatus from 'c/inquiryStatus';
import getStatus from '@salesforce/apex/InquiryIntakeController.getStatus';
import { CurrentPageReference } from 'lightning/navigation';

jest.mock('@salesforce/apex/InquiryIntakeController.getStatus', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/community/basePath', () => ({ __esModule: true, default: '/s' }), { virtual: true });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const STATUS = {
    caseNumber: '00001356',
    subject: 'ロボット掃除機の電源が入らない',
    status: 'Working',
    statusLabel: '対応中',
    createdDate: '2026-12-30T01:00:00.000Z',
    messages: [
        { direction: 'in', at: '2026-12-30T01:00:00.000Z', body: '電源が入りません。' },
        { direction: 'out', at: '2026-12-30T01:05:00.000Z', body: '電源ボタンを10秒長押ししてください。' }
    ],
    surveyUrl: 'http://localhost:8008/s/survey?t=abc',
    surveyAnswered: false
};

describe('c-inquiry-status', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
        sessionStorage.clear();
    });

    it('loads the case from the URL and the address saved at submission', async () => {
        sessionStorage.setItem('madoguchi:lastEmail', 'hanako@mail.example');
        getStatus.mockResolvedValue(STATUS);
        const el = createElement('c-inquiry-status', { is: InquiryStatus });
        document.body.appendChild(el);
        CurrentPageReference.emit({ state: { case: '00001356' } });
        await flush();

        expect(getStatus).toHaveBeenCalledWith({ caseNumber: '00001356', email: 'hanako@mail.example' });
        expect(el.shadowRoot.querySelector('[data-id="status"]').textContent).toBe('対応中');
        const messages = el.shadowRoot.querySelectorAll('.st-msg');
        expect(messages).toHaveLength(2);
        expect(messages[1].className).toContain('st-msg_out');
        expect(el.shadowRoot.querySelector('[data-id="survey-link"]').getAttribute('href')).toBe('/s/survey?t=abc');
    });

    it('asks for the address when it is not known, and reports a mismatch', async () => {
        getStatus.mockRejectedValue({ body: { message: '受付番号とメールアドレスの組み合わせが見つかりません。' } });
        const el = createElement('c-inquiry-status', { is: InquiryStatus });
        document.body.appendChild(el);
        CurrentPageReference.emit({ state: { case: '00001356' } });
        await flush();
        expect(getStatus).not.toHaveBeenCalled();

        const mail = el.shadowRoot.querySelector('[data-field="email"]');
        mail.value = 'other@mail.example';
        mail.dispatchEvent(new CustomEvent('input'));
        el.shadowRoot.querySelector('form').dispatchEvent(new CustomEvent('submit', { cancelable: true }));
        await flush();
        expect(getStatus).toHaveBeenCalledWith({ caseNumber: '00001356', email: 'other@mail.example' });
        expect(el.shadowRoot.querySelector('[data-id="error"]').textContent).toContain('見つかりません');
    });
});
