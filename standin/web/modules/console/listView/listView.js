import { LightningElement, api } from 'lwc';
import { get, navigate } from 'console/api';

/** A Case list view from its metadata (objects/Case/listViews): columns, filters, scope. */
export default class ListView extends LightningElement {
    @api
    get filterName() {
        return this._filter;
    }
    set filterName(value) {
        this._filter = value;
        this.load();
    }

    _filter;
    data;
    views = [];
    error;

    connectedCallback() {
        get('/ui/listviews').then((v) => {
            this.views = v;
        });
    }

    async load() {
        try {
            this.data = await get(`/ui/list/${this._filter}`);
            this.error = undefined;
        } catch (e) {
            this.error = e.message;
        }
    }

    get loaded() {
        return !!this.data;
    }

    get options() {
        return this.views.map((v) => ({ ...v, selected: v.name === this._filter }));
    }

    get rows() {
        return this.data.rows.map((r) => ({
            id: r.id,
            cells: r.cells.map((c, i) => ({
                key: `${r.id}-${c.field}`,
                display: c.display,
                isLink: i === 0 || c.field === 'Subject',
                href: `/lightning/r/Case/${r.id}/view`,
                className: c.field === 'SLA_Status__c' ? `hm-sla hm-sla_${(c.value || 'On_Track').toLowerCase()}` : c.field === 'Priority' && c.value === 'High' ? 'hm-pill hm-pill_high' : ''
            }))
        }));
    }

    changeView(e) {
        navigate(`/lightning/o/Case/list?filterName=${e.target.value}`);
    }

    refresh() {
        this.load();
    }
}
