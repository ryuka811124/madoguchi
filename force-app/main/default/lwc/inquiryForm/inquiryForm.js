import { LightningElement } from 'lwc';
import basePath from '@salesforce/community/basePath';
import suggestArticles from '@salesforce/apex/InquiryIntakeController.suggestArticles';
import submitInquiry from '@salesforce/apex/InquiryIntakeController.submitInquiry';
import { errorMessage } from 'c/caseUtils';

const DEBOUNCE_MS = 450;
const LAST_EMAIL_KEY = 'madoguchi:lastEmail';

/**
 * The support site's inquiry form. While the customer types, matching public
 * knowledge articles are offered (case deflection); on submit the inquiry becomes a
 * Case and is classified and routed at once (CaseTrigger + Case_Intake_Routing).
 */
export default class InquiryForm extends LightningElement {
    form = { name: '', email: '', phone: '', inquiryType: 'Inquiry', product: '', orderNumber: '', subject: '', description: '' };
    articles = [];
    openId;
    error;
    busy = false;
    result;

    timer;

    get types() {
        return [
            { value: 'Inquiry', label: 'お問い合わせ' },
            { value: 'Complaint', label: 'ご意見・苦情' },
            { value: 'Request', label: 'ご要望' }
        ].map((t) => ({ ...t, selected: t.value === this.form.inquiryType }));
    }

    handleInput(event) {
        const field = event.target.dataset.field;
        this.form = { ...this.form, [field]: event.target.value };
        if (field === 'subject' || field === 'description') {
            clearTimeout(this.timer);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this.timer = setTimeout(() => this.suggest(), DEBOUNCE_MS);
        }
    }

    async suggest() {
        try {
            this.articles = await suggestArticles({ subject: this.form.subject, description: this.form.description });
        } catch {
            this.articles = [];
        }
    }

    get hasArticles() {
        return this.articles.length > 0;
    }

    get articleItems() {
        return this.articles.map((a) => ({ ...a, open: a.id === this.openId }));
    }

    toggleArticle(event) {
        const id = event.currentTarget.dataset.id;
        this.openId = this.openId === id ? undefined : id;
    }

    async handleSubmit(event) {
        event.preventDefault();
        this.busy = true;
        this.error = undefined;
        try {
            this.result = await submitInquiry(this.form);
            try {
                sessionStorage.setItem(LAST_EMAIL_KEY, this.form.email);
            } catch {
                // storage may be unavailable; the status page then asks for the address
            }
        } catch (e) {
            this.error = errorMessage(e);
        } finally {
            this.busy = false;
        }
    }

    get statusUrl() {
        return `${basePath}/status?case=${encodeURIComponent(this.result.caseNumber)}`;
    }
}
