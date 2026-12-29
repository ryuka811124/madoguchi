import { createElement } from 'lwc';
import InquiryForm from 'c/inquiryForm';
import suggestArticles from '@salesforce/apex/InquiryIntakeController.suggestArticles';
import submitInquiry from '@salesforce/apex/InquiryIntakeController.submitInquiry';

jest.mock('@salesforce/apex/InquiryIntakeController.suggestArticles', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/InquiryIntakeController.submitInquiry', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/community/basePath', () => ({ __esModule: true, default: '/s' }), { virtual: true });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function type(el, field, value) {
    const input = el.shadowRoot.querySelector(`[data-field="${field}"]`);
    input.value = value;
    input.dispatchEvent(new CustomEvent('input'));
}

describe('c-inquiry-form', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    it('suggests public articles once the customer pauses typing', async () => {
        jest.useFakeTimers();
        suggestArticles.mockResolvedValue([{ id: 'ka01', title: 'ロボット掃除機 RV シリーズ：電源が入らない', answer: '電源スイッチを確認します。' }]);
        const el = createElement('c-inquiry-form', { is: InquiryForm });
        document.body.appendChild(el);

        type(el, 'subject', 'ロボット掃除機の');
        type(el, 'subject', 'ロボット掃除機の電源が入らない');
        jest.advanceTimersByTime(500);
        expect(suggestArticles).toHaveBeenCalledTimes(1);
        expect(suggestArticles).toHaveBeenCalledWith({ subject: 'ロボット掃除機の電源が入らない', description: '' });
        jest.useRealTimers();
        await flush();

        const hints = el.shadowRoot.querySelector('[data-id="hints"]');
        expect(hints.textContent).toContain('ロボット掃除機 RV シリーズ');
        hints.querySelector('.iq-hint__toggle').click();
        await flush();
        expect(el.shadowRoot.querySelector('.iq-hint__answer').textContent).toBe('電源スイッチを確認します。');
    });

    it('submits the inquiry and shows the case number with a link to its status', async () => {
        submitInquiry.mockResolvedValue({ caseNumber: '00001356', email: 'hanako@mail.example' });
        suggestArticles.mockResolvedValue([]);
        const el = createElement('c-inquiry-form', { is: InquiryForm });
        document.body.appendChild(el);

        type(el, 'subject', '電源が入らない');
        type(el, 'description', '充電台に置いてもランプが点きません。');
        type(el, 'name', '山田 花子');
        type(el, 'email', 'hanako@mail.example');
        el.shadowRoot.querySelector('form').dispatchEvent(new CustomEvent('submit', { cancelable: true }));
        await flush();

        expect(submitInquiry).toHaveBeenCalledWith(expect.objectContaining({ subject: '電源が入らない', name: '山田 花子', email: 'hanako@mail.example', inquiryType: 'Inquiry' }));
        expect(el.shadowRoot.querySelector('[data-id="case-number"]').textContent).toBe('00001356');
        expect(el.shadowRoot.querySelector('[data-id="status-link"]').getAttribute('href')).toBe('/s/status?case=00001356');
        expect(sessionStorage.getItem('madoguchi:lastEmail')).toBe('hanako@mail.example');
    });

    it('shows the server message when the inquiry is rejected', async () => {
        submitInquiry.mockRejectedValue({ body: { message: 'メールアドレスの形式を確認してください。' } });
        const el = createElement('c-inquiry-form', { is: InquiryForm });
        document.body.appendChild(el);
        el.shadowRoot.querySelector('form').dispatchEvent(new CustomEvent('submit', { cancelable: true }));
        await flush();
        expect(el.shadowRoot.querySelector('[data-id="error"]').textContent).toBe('メールアドレスの形式を確認してください。');
    });
});
