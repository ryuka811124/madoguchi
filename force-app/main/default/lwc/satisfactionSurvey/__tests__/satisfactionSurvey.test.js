import { createElement } from 'lwc';
import SatisfactionSurvey from 'c/satisfactionSurvey';
import getSurvey from '@salesforce/apex/SurveyController.getSurvey';
import submit from '@salesforce/apex/SurveyController.submit';
import { CurrentPageReference } from 'lightning/navigation';

jest.mock('@salesforce/apex/SurveyController.getSurvey', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/SurveyController.submit', () => ({ default: jest.fn() }), { virtual: true });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('c-satisfaction-survey', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('sends the chosen score and comment for the token in the URL', async () => {
        getSurvey.mockResolvedValue({ caseNumber: '00001356', subject: 'ロボット掃除機の電源が入らない', answered: false, score: null });
        submit.mockResolvedValue({ caseNumber: '00001356', subject: 'ロボット掃除機の電源が入らない', answered: true, score: 5 });
        const el = createElement('c-satisfaction-survey', { is: SatisfactionSurvey });
        document.body.appendChild(el);
        CurrentPageReference.emit({ state: { t: 'tok123' } });
        await flush();

        expect(getSurvey).toHaveBeenCalledWith({ token: 'tok123' });
        const button = el.shadowRoot.querySelector('[data-id="submit"]');
        expect(button.disabled).toBe(true);
        el.shadowRoot.querySelector('[data-value="5"]').click();
        await flush();
        expect(el.shadowRoot.querySelector('[data-value="5"]').getAttribute('aria-pressed')).toBe('true');
        const comment = el.shadowRoot.querySelector('textarea');
        comment.value = 'すぐに直りました';
        comment.dispatchEvent(new CustomEvent('input'));
        await flush();
        el.shadowRoot.querySelector('[data-id="submit"]').click();
        await flush();

        expect(submit).toHaveBeenCalledWith({ token: 'tok123', score: 5, comment: 'すぐに直りました' });
        expect(el.shadowRoot.querySelector('[data-id="thanks"]')).not.toBeNull();
    });

    it('shows the message for an unknown link', async () => {
        getSurvey.mockRejectedValue({ body: { message: 'アンケートが見つかりません。リンクを確認してください。' } });
        const el = createElement('c-satisfaction-survey', { is: SatisfactionSurvey });
        document.body.appendChild(el);
        CurrentPageReference.emit({ state: { t: 'nope' } });
        await flush();
        expect(el.shadowRoot.querySelector('[data-id="error"]').textContent).toContain('見つかりません');
    });
});
