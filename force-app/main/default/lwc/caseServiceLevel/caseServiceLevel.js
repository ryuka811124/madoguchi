import { LightningElement, api } from 'lwc';
import { subscribe, unsubscribe, onError } from 'lightning/empApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getServiceLevel from '@salesforce/apex/CaseConsoleController.getServiceLevel';
import escalate from '@salesforce/apex/CaseConsoleController.escalate';
import { formatRemaining, elapsedPercent, slaTone, formatDateTime, errorMessage } from 'c/caseUtils';

const CHANNEL = '/event/Case_Update__e';
const MILESTONE_LABELS = { First_Response: '初回応答', Resolution: '解決' };
const STATUS_LABELS = { On_Track: '順調', Warning: '期限間近', Violated: '期限超過', Met: '達成' };
const PRIORITY_LABELS = { High: '高', Medium: '中', Low: '低' };

/**
 * SLA panel on the case page: each entitlement milestone with a live countdown,
 * the case's SLA status and any escalation. Reloads when the case changes
 * (Case_Update__e), for example when the SLA monitor marks it violated.
 */
export default class CaseServiceLevel extends LightningElement {
    @api recordId;

    data;
    error;
    now = Date.now();
    showEscalate = false;
    reason = '';
    busy = false;

    offset = 0;
    timer;
    subscription;

    connectedCallback() {
        this.load();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.timer = setInterval(() => {
            this.now = Date.now();
        }, 1000);
        subscribe(CHANNEL, -1, (message) => {
            const payload = message.data.payload;
            if (payload.Case_Id__c === this.recordId) {
                this.load();
            }
        }).then((subscription) => {
            this.subscription = subscription;
        });
        onError((error) => {
            this.error = errorMessage(error);
        });
    }

    disconnectedCallback() {
        clearInterval(this.timer);
        if (this.subscription) {
            unsubscribe(this.subscription);
        }
    }

    async load() {
        try {
            const data = await getServiceLevel({ caseId: this.recordId });
            this.offset = new Date(data.serverNow).getTime() - Date.now();
            this.data = data;
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        }
    }

    get loaded() {
        return !!this.data;
    }

    get statusLabel() {
        return STATUS_LABELS[this.data.slaStatus] || '—';
    }

    get statusClass() {
        return `slds-badge sla-badge sla-badge_${slaTone(this.data.slaStatus)}`;
    }

    get priorityLabel() {
        return PRIORITY_LABELS[this.data.priority] || this.data.priority;
    }

    get milestones() {
        const now = this.now + this.offset;
        return this.data.milestones.map((m) => {
            const start = new Date(m.startDate).getTime();
            const target = new Date(m.targetDate).getTime();
            const done = !!m.completionDate;
            const end = done ? new Date(m.completionDate).getTime() : now;
            const remaining = target - end;
            let tone = 'success';
            if (m.isViolated || remaining < 0) tone = 'error';
            else if (!done && remaining <= Math.max(10 * 60 * 1000, (target - start) / 4)) tone = 'warning';
            const percent = elapsedPercent(start, target, end);
            let state;
            if (done) state = m.isViolated ? '期限後に完了' : '期限内に完了';
            else state = remaining < 0 ? '期限超過' : '残り';
            return {
                key: m.name,
                label: MILESTONE_LABELS[m.name] || m.name,
                done,
                state,
                remaining: done ? formatDateTime(m.completionDate) : formatRemaining(remaining),
                target: formatDateTime(m.targetDate),
                barStyle: `width: ${percent}%`,
                barClass: `sla-bar__value sla-bar__value_${tone}`,
                rowClass: `sla-milestone sla-milestone_${tone}`,
                icon: done ? '/_slds/icons/utility-sprite/svg/symbols.svg#check' : '/_slds/icons/utility-sprite/svg/symbols.svg#clock'
            };
        });
    }

    get escalated() {
        return this.data.escalationLevel > 0;
    }

    get escalationText() {
        return `レベル ${this.data.escalationLevel}・${formatDateTime(this.data.escalatedAt)}`;
    }

    toggleEscalate() {
        this.showEscalate = !this.showEscalate;
    }

    handleReason(event) {
        this.reason = event.target.value;
    }

    async confirmEscalate() {
        this.busy = true;
        try {
            await escalate({ caseId: this.recordId, reason: this.reason || '担当者が手動でエスカレーションしました' });
            this.showEscalate = false;
            this.reason = '';
            this.dispatchEvent(new ShowToastEvent({ title: 'エスカレーションしました', message: '上長に通知しました。', variant: 'success' }));
            await this.load();
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: 'エスカレーションできません', message: errorMessage(e), variant: 'error' }));
        } finally {
            this.busy = false;
        }
    }
}
