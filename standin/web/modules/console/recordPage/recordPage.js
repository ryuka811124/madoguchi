import { LightningElement, api } from 'lwc';
import { get, patch } from 'console/api';
import { listen } from 'standin/stream';

/**
 * A Case record page as its Lightning page (flexipages/Madoguchi_Case_Record_Page)
 * describes it: highlights panel (compact layout), path on Status, the project's
 * components in their regions, and the detail panel (page layout).
 */
export default class RecordPage extends LightningElement {
    @api
    get recordId() {
        return this._id;
    }
    set recordId(value) {
        this._id = value;
        this.view = undefined;
        this.load();
    }

    _id;
    view;
    error;
    selectedStep;
    busy = false;
    stop;
    timer;

    connectedCallback() {
        this.stop = listen((event) => {
            if (event.channel === '/event/Case_Update__e' && event.payload.Case_Id__c === this._id) {
                clearTimeout(this.timer);
                // eslint-disable-next-line @lwc/lwc/no-async-operation
                this.timer = setTimeout(() => this.load(), 250);
            }
        });
    }

    disconnectedCallback() {
        if (this.stop) this.stop();
    }

    async load() {
        const id = this._id;
        try {
            const view = await get(`/ui/record/${id}`);
            if (id !== this._id) return;
            this.view = view;
            this.selectedStep = undefined;
            this.error = undefined;
            this.dispatchEvent(new CustomEvent('tabtitle', { detail: { id, label: view.caseNumber, hint: view.title }, bubbles: true, composed: true }));
        } catch (e) {
            this.error = e.message;
        }
    }

    get loaded() {
        return !!this.view;
    }

    regionItems(name) {
        const page = this.view.page;
        const items = (page && page.regions[name]) || [];
        return items.map((c, i) => ({
            key: `${name}-${i}-${this._id}`,
            isTimeline: c.name === 'c:caseTimeline',
            isServiceLevel: c.name === 'c:caseServiceLevel',
            isClassification: c.name === 'c:caseClassification',
            isKnowledge: c.name === 'c:knowledgeSuggestions',
            isDetails: c.name === 'force:detailPanel'
        }));
    }

    get mainItems() {
        return this.regionItems('main');
    }

    get sideItems() {
        return this.regionItems('sidebar');
    }

    get highlights() {
        return this.view.compact.filter((f) => f.name !== 'Subject' && f.name !== 'CaseNumber').map((f) => ({
            ...f,
            className: f.name === 'SLA_Status__c' ? `hm-sla hm-sla_${(f.value || 'On_Track').toLowerCase()}` : f.name === 'Priority' && f.value === 'High' ? 'hm-pill hm-pill_high' : 'rp-hl__value'
        }));
    }

    get steps() {
        const p = this.view.path;
        const at = p.steps.findIndex((s) => s.value === p.value);
        const chosen = this.selectedStep || p.value;
        return p.steps.map((s, i) => {
            let cls = 'slds-path__item';
            if (i < at) cls += ' slds-is-complete';
            if (i === at) cls += ' slds-is-current';
            if (i > at) cls += ' slds-is-incomplete';
            if (s.value === chosen) cls += ' slds-is-active';
            if (s.value === p.value && s.closed) cls += ' slds-is-won';
            return { ...s, className: cls, selected: s.value === chosen ? 'true' : 'false' };
        });
    }

    get pathButtonLabel() {
        if (!this.selectedStep || this.selectedStep === this.view.path.value) return '状況を選んでください';
        const step = this.view.path.steps.find((s) => s.value === this.selectedStep);
        return step.closed ? 'ケースを完了にする' : `「${step.label}」に変更`;
    }

    get pathDisabled() {
        return this.busy || !this.selectedStep || this.selectedStep === this.view.path.value;
    }

    selectStep(e) {
        e.preventDefault();
        this.selectedStep = e.currentTarget.dataset.value;
    }

    async applyStep() {
        this.busy = true;
        try {
            this.view = await patch(`/ui/record/${this._id}`, { fields: { Status: this.selectedStep } });
            const step = this.view.path.steps.find((s) => s.value === this.view.path.value);
            this.dispatchEvent(
                new CustomEvent('lightning__showtoast', {
                    detail: { title: step.closed ? 'ケースを完了にしました' : `状況を「${step.label}」に変更しました`, message: step.closed ? 'お客様に満足度アンケートを送りました。' : '', variant: 'success' },
                    bubbles: true,
                    composed: true
                })
            );
            this.selectedStep = undefined;
        } catch (e) {
            this.dispatchEvent(new CustomEvent('lightning__showtoast', { detail: { title: '変更できません', message: e.message, variant: 'error' }, bubbles: true, composed: true }));
        } finally {
            this.busy = false;
        }
    }

    get sections() {
        return this.view.sections.map((s, i) => ({
            key: `s${i}`,
            label: s.label,
            fields: s.columns[0].map((f, j) => [f, s.columns[1][j]]).flat().concat(s.columns[1].slice(s.columns[0].length)).filter(Boolean).map((f) => ({
                ...f,
                isLink: !!f.href,
                isLong: f.type === 'LongTextArea'
            }))
        }));
    }
}
