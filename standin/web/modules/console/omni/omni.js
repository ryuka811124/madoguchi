import { LightningElement, api } from 'lwc';
import { get, post, relative } from 'console/api';
import { listen } from 'standin/stream';

/**
 * Omni-Channel: the agent's presence (only "対応可能" agents receive routed cases),
 * workload against capacity, and the agent's open work.
 */
export default class Omni extends LightningElement {
    @api compact = false;

    data;
    busy = false;
    stop;
    timer;

    connectedCallback() {
        this.load();
        this.stop = listen((event) => {
            if (event.channel === '/presence' || event.channel === '/event/Case_Update__e' || event.channel === '/notifications') {
                clearTimeout(this.timer);
                // eslint-disable-next-line @lwc/lwc/no-async-operation
                this.timer = setTimeout(() => this.load(), 300);
            }
        });
    }

    disconnectedCallback() {
        if (this.stop) this.stop();
    }

    async load() {
        this.data = await get('/ui/omni');
    }

    get loaded() {
        return !!this.data;
    }

    get statuses() {
        const all = [...this.data.statuses, { developerName: 'Offline', label: 'オフライン' }];
        return all.map((s) => ({
            ...s,
            className: `om-status om-status_${s.developerName.toLowerCase()}${s.developerName === this.data.status ? ' om-status_on' : ''}`,
            pressed: s.developerName === this.data.status ? 'true' : 'false'
        }));
    }

    get workloadText() {
        const w = this.data.workload;
        return w.capacity ? `${w.open} / ${w.capacity} 件` : `${w.open} 件`;
    }

    get workloadStyle() {
        const w = this.data.workload;
        return `width: ${w.capacity ? Math.min(100, (w.open / w.capacity) * 100) : 0}%`;
    }

    get work() {
        return this.data.work.map((c) => ({
            ...c,
            href: `/lightning/r/Case/${c.id}/view`,
            age: relative(c.createdDate),
            slaClass: `hm-sla hm-sla_${(c.sla || 'On_Track').toLowerCase()}`,
            priorityClass: c.priority === 'High' ? 'hm-pill hm-pill_high' : 'hm-pill'
        }));
    }

    get hasWork() {
        return this.data.work.length > 0;
    }

    get rootClass() {
        return this.compact ? 'om om_compact' : 'om';
    }

    async setStatus(e) {
        const status = e.currentTarget.dataset.status;
        this.busy = true;
        try {
            await post('/ui/presence', { status });
            this.dispatchEvent(new CustomEvent('presencechange', { detail: status, bubbles: true, composed: true }));
            await this.load();
        } finally {
            this.busy = false;
        }
    }
}
