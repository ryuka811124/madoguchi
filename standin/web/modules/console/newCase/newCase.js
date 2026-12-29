import { LightningElement } from 'lwc';
import { post, navigate } from 'console/api';

const ORIGINS = [
    { value: 'Phone', label: '電話' },
    { value: 'Email', label: 'メール' },
    { value: 'Chat', label: 'チャット' },
    { value: 'Web', label: 'Web' }
];
const TYPES = [
    { value: 'Inquiry', label: 'お問い合わせ' },
    { value: 'Complaint', label: 'ご意見・苦情' },
    { value: 'Request', label: 'ご要望' }
];

/** New case taken by an agent (a phone call, for example). Saved through the same path as every inquiry. */
export default class NewCase extends LightningElement {
    fields = { Origin: 'Phone', Inquiry_Type__c: 'Inquiry', Subject: '', Description: '', SuppliedName: '', SuppliedEmail: '', SuppliedPhone: '', Product_Name__c: '', Order_Number__c: '' };
    error;
    busy = false;

    get origins() {
        return ORIGINS.map((o) => ({ ...o, selected: o.value === this.fields.Origin }));
    }

    get types() {
        return TYPES.map((o) => ({ ...o, selected: o.value === this.fields.Inquiry_Type__c }));
    }

    handleInput(e) {
        this.fields = { ...this.fields, [e.target.dataset.field]: e.target.value };
    }

    cancel() {
        history.back();
    }

    async save(e) {
        e.preventDefault();
        this.busy = true;
        try {
            const res = await post('/ui/record', { fields: this.fields });
            this.dispatchEvent(new CustomEvent('lightning__showtoast', { detail: { title: `ケース ${res.caseNumber} を作成しました`, variant: 'success' }, bubbles: true, composed: true }));
            navigate(`/lightning/r/Case/${res.id}/view`);
        } catch (err) {
            this.error = err.message;
        } finally {
            this.busy = false;
        }
    }
}
