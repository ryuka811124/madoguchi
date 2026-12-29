import { LightningElement, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import basePath from '@salesforce/community/basePath';
import getStatus from '@salesforce/apex/InquiryIntakeController.getStatus';
import { formatDateTime, errorMessage } from 'c/caseUtils';

const LAST_EMAIL_KEY = 'madoguchi:lastEmail';
const STATUS_TONE = { New: 'new', Working: 'working', Waiting: 'waiting', Escalated: 'working', Closed: 'closed' };

/** The customer checks an inquiry with its number and their email address. */
export default class InquiryStatus extends LightningElement {
    caseNumber = '';
    email = '';
    data;
    error;
    busy = false;

    @wire(CurrentPageReference)
    setPage(pageRef) {
        const number = pageRef && pageRef.state && pageRef.state.case;
        if (number && !this.caseNumber) {
            this.caseNumber = number;
            try {
                this.email = sessionStorage.getItem(LAST_EMAIL_KEY) || '';
            } catch {
                this.email = '';
            }
            if (this.email) this.load();
        }
    }

    handleInput(event) {
        this[event.target.dataset.field] = event.target.value;
    }

    handleSubmit(event) {
        event.preventDefault();
        this.load();
    }

    async load() {
        this.busy = true;
        try {
            this.data = await getStatus({ caseNumber: this.caseNumber.trim(), email: this.email.trim() });
            this.error = undefined;
        } catch (e) {
            this.data = undefined;
            this.error = errorMessage(e);
        } finally {
            this.busy = false;
        }
    }

    get statusClass() {
        return `st-badge st-badge_${STATUS_TONE[this.data.status] || 'new'}`;
    }

    get messages() {
        return this.data.messages.map((m, i) => ({
            key: `${i}`,
            from: m.direction === 'in' ? 'あなた' : 'サポート担当',
            className: m.direction === 'in' ? 'st-msg st-msg_in' : 'st-msg st-msg_out',
            at: formatDateTime(m.at),
            body: m.body
        }));
    }

    get created() {
        return formatDateTime(this.data.createdDate);
    }

    get showSurvey() {
        return !!this.data.surveyUrl && !this.data.surveyAnswered;
    }

    get surveyLink() {
        return this.data.surveyUrl ? this.data.surveyUrl.replace(/^https?:\/\/[^/]+\/s/, basePath) : '';
    }
}
