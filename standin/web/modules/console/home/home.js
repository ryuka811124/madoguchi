import { LightningElement, api } from 'lwc';
import { get } from 'console/api';
import { listen } from 'standin/stream';

/** Home: the agent's dashboard, Omni-Channel status and work, and every open case. */
export default class Home extends LightningElement {
    @api dashboard;

    list;
    stop;
    timer;

    connectedCallback() {
        this.loadList();
        this.stop = listen((event) => {
            if (event.channel !== '/event/Case_Update__e') return;
            clearTimeout(this.timer);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this.timer = setTimeout(() => this.loadList(), 600);
        });
    }

    disconnectedCallback() {
        if (this.stop) this.stop();
    }

    async loadList() {
        this.list = await get('/ui/list/All_Open_Cases');
    }

    get rows() {
        if (!this.list) return [];
        return this.list.rows.slice(0, 9).map((r) => {
            const cell = (f) => r.cells.find((c) => c.field === f) || {};
            const sla = cell('SLA_Status__c').value;
            return {
                id: r.id,
                href: `/lightning/r/Case/${r.id}/view`,
                number: cell('CaseNumber').display,
                subject: cell('Subject').display,
                owner: cell('OwnerId').display,
                priority: cell('Priority').display,
                priorityClass: cell('Priority').value === 'High' ? 'hm-pill hm-pill_high' : 'hm-pill',
                sla: cell('SLA_Status__c').display,
                slaClass: `hm-sla hm-sla_${(sla || 'On_Track').toLowerCase()}`
            };
        });
    }

    get total() {
        return this.list ? this.list.total : 0;
    }
}
