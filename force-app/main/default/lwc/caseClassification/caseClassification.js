import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { subscribe, unsubscribe } from 'lightning/empApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getClassification from '@salesforce/apex/CaseConsoleController.getClassification';
import applyCategory from '@salesforce/apex/CaseConsoleController.applyCategory';
import { confidenceTone, sentimentLabel, errorMessage } from 'c/caseUtils';

const CHANNEL = '/event/Case_Update__e';
const METHOD_LABELS = { Model: '分類モデル', Rules: 'キーワードルール', AI: 'AI（Claude）', Agent: '担当者' };

/**
 * Why the case went where it did: the classifier's category and confidence, the words
 * that decided it, the sentiment, the recommended agent, and similar closed cases.
 * The agent can correct the category; corrections become training data for the
 * next model (ClassifierTrainingBatch).
 */
export default class CaseClassification extends NavigationMixin(LightningElement) {
    @api recordId;

    data;
    error;
    selected;
    busy = false;
    subscription;

    connectedCallback() {
        this.load();
        subscribe(CHANNEL, -1, (message) => {
            const payload = message.data.payload;
            if (payload.Case_Id__c === this.recordId && payload.Change__c !== 'Sla') {
                this.load();
            }
        }).then((subscription) => {
            this.subscription = subscription;
        });
    }

    disconnectedCallback() {
        if (this.subscription) {
            unsubscribe(this.subscription);
        }
    }

    async load() {
        try {
            this.data = await getClassification({ caseId: this.recordId });
            this.selected = this.data.category || this.data.suggestedCategory || '';
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        }
    }

    get loaded() {
        return !!this.data;
    }

    labelOf(category) {
        return (category && this.data.categoryLabels[category]) || '未分類';
    }

    get categoryLabel() {
        return this.labelOf(this.data.category || this.data.suggestedCategory);
    }

    get confirmed() {
        return !!this.data.category;
    }

    get stateText() {
        if (this.data.category) {
            return `${METHOD_LABELS[this.data.method] || '—'}で確定`;
        }
        return '確信度が低いため、振り分け待ち';
    }

    get confidenceText() {
        const c = this.data.confidence;
        return c === null || c === undefined ? '—' : `${c.toFixed(1)}%`;
    }

    get confidenceClass() {
        return `cls-confidence cls-confidence_${confidenceTone(this.data.confidence)}`;
    }

    get ranking() {
        const ranking = (this.data.detail && this.data.detail.ranking) || [];
        return ranking.slice(0, 3).map((s, i) => ({
            key: s.category,
            label: this.labelOf(s.category),
            percent: `${s.probability.toFixed(1)}%`,
            barStyle: `width: ${Math.max(2, s.probability)}%`,
            barClass: i === 0 ? 'cls-bar__value cls-bar__value_top' : 'cls-bar__value'
        }));
    }

    get keywords() {
        return (this.data.detail && this.data.detail.keywords) || [];
    }

    get evidence() {
        return (this.data.detail && this.data.detail.evidence) || [];
    }

    get hasKeywords() {
        return this.keywords.length > 0;
    }

    get hasEvidence() {
        return this.evidence.length > 0;
    }

    get sentimentText() {
        const s = this.data.sentiment;
        return s === null || s === undefined ? '—' : `${sentimentLabel(s)}（${s.toFixed(2)}）`;
    }

    get sentimentClass() {
        const s = this.data.sentiment;
        return s !== null && s !== undefined && s <= -0.5 ? 'cls-sentiment cls-sentiment_negative' : 'cls-sentiment';
    }

    get isComplaint() {
        return this.data.inquiryType === 'Complaint';
    }

    get recommendation() {
        return this.data.recommendation;
    }

    get ownerText() {
        return this.data.ownerName || '—';
    }

    get recommendedText() {
        const r = this.data.recommendation;
        return r.agentName ? r.agentName : 'キューで待機';
    }

    get options() {
        return Object.keys(this.data.categoryLabels).map((value) => ({
            value,
            label: this.data.categoryLabels[value],
            selected: value === this.selected
        }));
    }

    get similar() {
        return this.data.similar.map((s) => ({ ...s, categoryLabel: this.labelOf(s.category), similarityText: `${s.similarity}%` }));
    }

    get hasSimilar() {
        return this.data.similar.length > 0;
    }

    get applyDisabled() {
        return this.busy || !this.selected || (this.selected === this.data.category && this.confirmed);
    }

    handleSelect(event) {
        this.selected = event.target.value;
    }

    async handleApply() {
        this.busy = true;
        try {
            this.data = await applyCategory({ caseId: this.recordId, category: this.selected, reroute: true });
            const owner = this.data.ownerName ? `${this.data.ownerName} さんに割り当てました。` : 'キューに戻しました。';
            this.dispatchEvent(new ShowToastEvent({ title: `分類を「${this.labelOf(this.selected)}」に確定`, message: owner, variant: 'success' }));
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: '分類を変更できません', message: errorMessage(e), variant: 'error' }));
        } finally {
            this.busy = false;
        }
    }

    openCase(event) {
        event.preventDefault();
        this[NavigationMixin.Navigate]({
            type: 'standard__recordPage',
            attributes: { recordId: event.currentTarget.dataset.id, objectApiName: 'Case', actionName: 'view' }
        });
    }
}
