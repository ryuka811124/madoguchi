import { createElement } from 'lwc';
import CaseTimeline from 'c/caseTimeline';
import getTimeline from '@salesforce/apex/CaseConsoleController.getTimeline';
import sendReply from '@salesforce/apex/CaseConsoleController.sendReply';
import addNote from '@salesforce/apex/CaseConsoleController.addNote';
import { subscribe } from 'lightning/messageService';

jest.mock('@salesforce/apex/CaseConsoleController.getTimeline', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.sendReply', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.logCall', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CaseConsoleController.addNote', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/messageChannel/Knowledge_Insert__c', () => ({ default: { channel: 'Knowledge_Insert__c' } }), { virtual: true });

const ID = '500000000000001AAA';
const incoming = { id: '02s1', kind: 'emailIn', at: new Date().toISOString(), actor: '山田 花子', title: 'ロボット掃除機の電源が入らない', body: '充電台に置いてもランプが点きません。' };
const change = { id: '0171', kind: 'change', at: new Date(Date.now() - 1000).toISOString(), actor: 'Automated Process', title: '所有者', body: '振り分け待ち → 佐藤 健' };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount() {
    const el = createElement('c-case-timeline', { is: CaseTimeline });
    el.recordId = ID;
    document.body.appendChild(el);
    await flush();
    return el;
}

describe('c-case-timeline', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('lists the conversation and changes, newest first', async () => {
        getTimeline.mockResolvedValue([incoming, change]);
        const el = await mount();
        const items = el.shadowRoot.querySelectorAll('.tl-item');
        expect(items).toHaveLength(2);
        expect(items[0].textContent).toContain('お客様からのメール');
        expect(items[0].querySelector('.tl-text').textContent).toBe('充電台に置いてもランプが点きません。');
        expect(items[1].querySelector('.tl-title').textContent).toBe('所有者: 振り分け待ち → 佐藤 健');
    });

    it('puts an inserted knowledge answer into the reply and sends it', async () => {
        getTimeline.mockResolvedValue([incoming]);
        const el = await mount();
        const onMessage = subscribe.mock.calls[0][2];
        onMessage({ recordId: 'another', body: 'ignored' });
        onMessage({ recordId: ID, title: '記事', body: '電源ボタンを10秒長押ししてください。' });
        await flush();
        const body = el.shadowRoot.querySelector('[data-id="body"]');
        expect(body.value).toBe('電源ボタンを10秒長押ししてください。');

        const reply = { id: '02s2', kind: 'emailOut', at: new Date().toISOString(), actor: '佐藤 健', title: 'Re: ロボット掃除機の電源が入らない', body: body.value };
        sendReply.mockResolvedValue([reply, incoming]);
        el.shadowRoot.querySelector('[data-id="send"]').click();
        await flush();

        expect(sendReply).toHaveBeenCalledWith({ caseId: ID, body: '電源ボタンを10秒長押ししてください。' });
        expect(el.shadowRoot.querySelectorAll('.tl-item')).toHaveLength(2);
        expect(el.shadowRoot.querySelector('[data-id="body"]').value).toBe('');
    });

    it('saves an internal note from the note tab', async () => {
        getTimeline.mockResolvedValue([]);
        addNote.mockResolvedValue([]);
        const el = await mount();
        el.shadowRoot.querySelector('[data-mode="note"]').click();
        await flush();
        const body = el.shadowRoot.querySelector('[data-id="body"]');
        body.value = '交換品の在庫を確認中';
        body.dispatchEvent(new CustomEvent('input'));
        await flush();
        el.shadowRoot.querySelector('[data-id="send"]').click();
        await flush();
        expect(addNote).toHaveBeenCalledWith({ caseId: ID, body: '交換品の在庫を確認中' });
    });
});
