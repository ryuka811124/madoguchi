import { LightningElement } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getSetup from '@salesforce/apex/ClassifierAdminController.getSetup';
import retrain from '@salesforce/apex/ClassifierAdminController.retrain';
import { formatDateTime, errorMessage } from 'c/caseUtils';

const SIGNALS = [
    { value: 'Category', label: '分類のキーワード' },
    { value: 'Sentiment', label: '感情のキーワード' },
    { value: 'Urgent', label: '緊急のキーワード' }
];
const POLL_MS = 1500;
const POLL_TRIES = 20;

/**
 * Supervisors' page for the inquiry classifier: the active model and its history,
 * category routing (Category_Route__mdt), keyword rules (Classification_Rule__mdt),
 * and retraining (ClassifierTrainingBatch) on demand.
 */
export default class ClassifierAdmin extends LightningElement {
    setup;
    error;
    training = false;

    connectedCallback() {
        this.load();
    }

    async load() {
        try {
            this.setup = await getSetup();
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        }
        return this.setup;
    }

    get loaded() {
        return !!this.setup;
    }

    get active() {
        return this.setup.models.find((m) => m.active);
    }

    get activeAccuracy() {
        const a = this.active;
        return a && a.accuracy !== null && a.accuracy !== undefined ? `${a.accuracy.toFixed(1)}%` : '—';
    }

    get activeTrainedAt() {
        return this.active ? formatDateTime(this.active.trainedAt) : '—';
    }

    get models() {
        return this.setup.models.map((m) => ({
            ...m,
            trainedAtText: formatDateTime(m.trainedAt),
            accuracyText: m.accuracy === null || m.accuracy === undefined ? '—' : `${m.accuracy.toFixed(1)}%`,
            rowClass: m.active ? 'ca-active-row' : ''
        }));
    }

    get routes() {
        return this.setup.routes.map((r) => ({ ...r, thresholdText: `${r.threshold}%` }));
    }

    get ruleGroups() {
        return SIGNALS.map((s) => ({
            ...s,
            rules: this.setup.rules
                .filter((r) => r.signal === s.value)
                .map((r) => ({ ...r, text: r.categoryLabel ? `${r.keyword} → ${r.categoryLabel}` : r.keyword, weightText: r.weight > 0 ? `+${r.weight}` : `${r.weight}` }))
        }));
    }

    get aiText() {
        return this.setup.aiEnabled ? `有効（${this.setup.aiModel}）` : '無効';
    }

    get retrainDisabled() {
        return this.training || !this.setup.canRetrain;
    }

    get retrainLabel() {
        return this.training ? '学習中…' : '今すぐ再学習';
    }

    async handleRetrain() {
        const before = this.active ? this.active.id : null;
        this.training = true;
        try {
            await retrain();
            let latest;
            for (let i = 0; i < POLL_TRIES; i++) {
                // eslint-disable-next-line no-await-in-loop
                const setup = await this.load();
                latest = setup && setup.models.find((m) => m.active);
                if (latest && latest.id !== before) break;
                // eslint-disable-next-line no-await-in-loop, @lwc/lwc/no-async-operation
                await new Promise((resolve) => setTimeout(resolve, POLL_MS));
            }
            this.dispatchEvent(
                new ShowToastEvent({
                    title: '新しい分類モデルを有効にしました',
                    message: `${latest.name}・学習 ${latest.trainedCases} 件・正解率 ${latest.accuracy}%`,
                    variant: 'success'
                })
            );
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: '再学習できません', message: errorMessage(e), variant: 'error' }));
        } finally {
            this.training = false;
        }
    }
}
