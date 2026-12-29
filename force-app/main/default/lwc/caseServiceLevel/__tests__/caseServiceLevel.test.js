import { createElement } from 'lwc';
import CaseServiceLevel from 'c/caseServiceLevel';
import getServiceLevel from '@salesforce/apex/CaseConsoleController.getServiceLevel';
import escalate from '@salesforce/apex/CaseConsoleController.escalate';
import { subscribe } from 'lightning/empApi';

jest.mock('@salesforce/apex/CaseConsoleController.getServiceLevel', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.escalate', () => ({ default: jest.fn() }), { virtual: true });

const NOW = '2026-12-30T10:00:00.000Z';
const at = (min) => new Date(Date.parse(NOW) + min * 60000).toISOString();

const level = (overrides = {}) => ({
    slaStatus: 'Warning',
    priority: 'High',
    escalationLevel: 0,
    escalatedAt: null,
    escalationReason: null,
    serverNow: NOW,
    milestones: [
        { name: 'First_Response', startDate: at(-25), targetDate: at(5), completionDate: null, isViolated: false },
        { name: 'Resolution', startDate: at(-25), targetDate: at(455), completionDate: null, isViolated: false }
    ],
    ...overrides
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('c-case-service-level', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setTimeout'] });
        jest.setSystemTime(new Date(NOW));
    });
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    it('shows the SLA status and a countdown per milestone', async () => {
        getServiceLevel.mockResolvedValue(level());
        const el = createElement('c-case-service-level', { is: CaseServiceLevel });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        expect(getServiceLevel).toHaveBeenCalledWith({ caseId: '500000000000001AAA' });
        expect(el.shadowRoot.querySelector('[data-id="status"]').textContent).toBe('期限間近');
        const rows = el.shadowRoot.querySelectorAll('[data-milestone]');
        expect(rows).toHaveLength(2);
        expect(rows[0].querySelector('[data-id="countdown"]').textContent).toBe('5分00秒');
        expect(rows[0].className).toContain('sla-milestone_warning');
        expect(rows[1].querySelector('[data-id="countdown"]').textContent).toBe('7時間35分');
    });

    it('reloads when a Case_Update__e event names this case', async () => {
        getServiceLevel.mockResolvedValue(level());
        const el = createElement('c-case-service-level', { is: CaseServiceLevel });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();
        expect(subscribe).toHaveBeenCalledWith('/event/Case_Update__e', -1, expect.any(Function));

        getServiceLevel.mockResolvedValue(level({ slaStatus: 'Violated', escalationLevel: 1, escalatedAt: NOW, escalationReason: 'SLA の期限を超過しました（優先度 High）' }));
        const onEvent = subscribe.mock.calls[0][2];
        onEvent({ data: { payload: { Case_Id__c: 'someOtherCase' } } });
        onEvent({ data: { payload: { Case_Id__c: '500000000000001AAA' } } });
        await flush();

        expect(getServiceLevel).toHaveBeenCalledTimes(2);
        expect(el.shadowRoot.querySelector('[data-id="status"]').textContent).toBe('期限超過');
        expect(el.shadowRoot.querySelector('[data-id="escalation"]').textContent).toContain('SLA の期限を超過しました');
    });

    it('escalates by hand with the reason the agent gives', async () => {
        getServiceLevel.mockResolvedValue(level());
        escalate.mockResolvedValue({ escalated: true });
        const el = createElement('c-case-service-level', { is: CaseServiceLevel });
        el.recordId = '500000000000001AAA';
        document.body.appendChild(el);
        await flush();

        el.shadowRoot.querySelector('[data-id="escalate"]').click();
        await flush();
        const reason = el.shadowRoot.querySelector('textarea');
        reason.value = 'お客様から再度のお電話';
        reason.dispatchEvent(new CustomEvent('input'));
        el.shadowRoot.querySelector('.slds-button_destructive').click();
        await flush();

        expect(escalate).toHaveBeenCalledWith({ caseId: '500000000000001AAA', reason: 'お客様から再度のお電話' });
    });
});
