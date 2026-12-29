import { LightningElement, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import getSurvey from '@salesforce/apex/SurveyController.getSurvey';
import submit from '@salesforce/apex/SurveyController.submit';
import { errorMessage } from 'c/caseUtils';

const SCORES = [
    { value: 1, label: 'とても不満' },
    { value: 2, label: '不満' },
    { value: 3, label: 'ふつう' },
    { value: 4, label: '満足' },
    { value: 5, label: 'とても満足' }
];

/** The CSAT survey the Case_Closed_Survey flow sends when a case is closed. */
export default class SatisfactionSurvey extends LightningElement {
    token;
    survey;
    score;
    comment = '';
    error;
    busy = false;

    @wire(CurrentPageReference)
    setPage(pageRef) {
        const token = pageRef && pageRef.state && pageRef.state.t;
        if (token && token !== this.token) {
            this.token = token;
            this.load();
        }
    }

    async load() {
        try {
            this.survey = await getSurvey({ token: this.token });
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        }
    }

    get scores() {
        return SCORES.map((s) => ({
            ...s,
            className: s.value === this.score ? 'sv-score sv-score_on' : 'sv-score',
            pressed: s.value === this.score ? 'true' : 'false'
        }));
    }

    get submitDisabled() {
        return this.busy || !this.score;
    }

    pick(event) {
        this.score = Number(event.currentTarget.dataset.value);
    }

    handleComment(event) {
        this.comment = event.target.value;
    }

    async handleSubmit() {
        this.busy = true;
        try {
            this.survey = await submit({ token: this.token, score: this.score, comment: this.comment });
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        } finally {
            this.busy = false;
        }
    }
}
