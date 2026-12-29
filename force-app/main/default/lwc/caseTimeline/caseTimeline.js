import { LightningElement, api, wire } from 'lwc';
import { subscribe as subscribeEvents, unsubscribe as unsubscribeEvents } from 'lightning/empApi';
import { subscribe, unsubscribe, MessageContext } from 'lightning/messageService';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import KNOWLEDGE_INSERT from '@salesforce/messageChannel/Knowledge_Insert__c';
import getTimeline from '@salesforce/apex/CaseConsoleController.getTimeline';
import sendReply from '@salesforce/apex/CaseConsoleController.sendReply';
import logCall from '@salesforce/apex/CaseConsoleController.logCall';
import addNote from '@salesforce/apex/CaseConsoleController.addNote';
import { relativeTime, formatDateTime, errorMessage } from 'c/caseUtils';

const CHANNEL = '/event/Case_Update__e';
const SPRITE = '/_slds/icons/standard-sprite/svg/symbols.svg#';

const MODES = [
    { value: 'email', label: 'メールで返信', placeholder: 'お客様への返信を入力…', button: '送信', action: sendReply, param: 'body', done: '返信を送信しました' },
    { value: 'call', label: '通話を記録', placeholder: 'お電話の内容を入力…', button: '記録', action: logCall, param: 'summary', done: '通話を記録しました' },
    { value: 'note', label: '社内メモ', placeholder: 'チーム向けのメモ（お客様には見えません）', button: '保存', action: addNote, param: 'body', done: 'メモを保存しました' }
];

const KINDS = {
    emailIn: { icon: 'email', className: 'slds-icon-standard-email', label: 'お客様からのメール' },
    emailOut: { icon: 'email', className: 'slds-icon-standard-email tl-icon_out', label: '返信' },
    call: { icon: 'log_a_call', className: 'slds-icon-standard-log-a-call', label: '通話' },
    note: { icon: 'note', className: 'slds-icon-standard-note', label: '社内メモ' },
    change: { icon: 'record_update', className: 'slds-icon-standard-record-update', label: '変更' }
};

/**
 * The case's conversation and activity, newest first, with a composer for email
 * replies, call logs and internal notes. Knowledge articles inserted from
 * knowledgeSuggestions arrive over the Knowledge_Insert message channel.
 */
export default class CaseTimeline extends LightningElement {
    @api recordId;

    @wire(MessageContext) messageContext;

    items = [];
    error;
    mode = 'email';
    body = '';
    busy = false;
    now = Date.now();

    messageSubscription;
    eventSubscription;

    connectedCallback() {
        this.load();
        this.messageSubscription = subscribe(this.messageContext, KNOWLEDGE_INSERT, (message) => this.insertArticle(message));
        subscribeEvents(CHANNEL, -1, (message) => {
            if (message.data.payload.Case_Id__c === this.recordId) {
                this.load();
            }
        }).then((subscription) => {
            this.eventSubscription = subscription;
        });
    }

    disconnectedCallback() {
        unsubscribe(this.messageSubscription);
        if (this.eventSubscription) {
            unsubscribeEvents(this.eventSubscription);
        }
    }

    async load() {
        try {
            this.items = await getTimeline({ caseId: this.recordId });
            this.now = Date.now();
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        }
    }

    insertArticle(message) {
        if (message.recordId !== this.recordId) return;
        this.mode = 'email';
        this.body = this.body ? `${this.body}\n\n${message.body}` : message.body;
        this.syncBody();
    }

    /** A textarea's text is a property, not an attribute: set it when code changes the draft. */
    syncBody() {
        if (this.refs.body) {
            this.refs.body.value = this.body;
        }
    }

    get modes() {
        return MODES.map((m) => ({
            ...m,
            className: m.value === this.mode ? 'slds-tabs_default__item slds-is-active' : 'slds-tabs_default__item',
            selected: m.value === this.mode
        }));
    }

    get current() {
        return MODES.find((m) => m.value === this.mode);
    }

    get sendDisabled() {
        return this.busy || !this.body.trim();
    }

    get entries() {
        return this.items.map((item) => {
            const kind = KINDS[item.kind] || KINDS.change;
            return {
                ...item,
                icon: SPRITE + kind.icon,
                iconClass: `slds-icon_container ${kind.className}`,
                kindLabel: kind.label,
                when: relativeTime(item.at, this.now),
                whenFull: formatDateTime(item.at),
                isChange: item.kind === 'change',
                showBody: item.kind !== 'change' && !!item.body,
                rowClass: `tl-item tl-item_${item.kind}`
            };
        });
    }

    get isEmpty() {
        return this.items.length === 0;
    }

    selectMode(event) {
        event.preventDefault();
        this.mode = event.currentTarget.dataset.mode;
    }

    handleBody(event) {
        this.body = event.target.value;
    }

    async handleSend() {
        const mode = this.current;
        this.busy = true;
        try {
            this.items = await mode.action({ caseId: this.recordId, [mode.param]: this.body });
            this.now = Date.now();
            this.body = '';
            this.syncBody();
            this.dispatchEvent(new ShowToastEvent({ title: mode.done, variant: 'success' }));
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: '保存できません', message: errorMessage(e), variant: 'error' }));
        } finally {
            this.busy = false;
        }
    }
}
