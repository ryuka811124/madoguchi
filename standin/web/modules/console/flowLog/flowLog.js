import { LightningElement } from 'lwc';
import { get } from 'console/api';
import { listen } from 'standin/stream';

const LABELS = {
    Case_Intake_Routing: '受付・振り分け',
    Case_Sla_Escalation: 'SLA 超過のエスカレーション',
    Case_Closed_Survey: '完了時のアンケート送信',
    Survey_Answered: 'アンケート回答の反映'
};

/** Recent record-triggered flow interviews and the elements each one ran. */
export default class FlowLog extends LightningElement {
    runs = [];
    stop;
    timer;

    connectedCallback() {
        this.load();
        this.stop = listen(() => {
            clearTimeout(this.timer);
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this.timer = setTimeout(() => this.load(), 400);
        });
    }

    disconnectedCallback() {
        if (this.stop) this.stop();
    }

    async load() {
        this.runs = await get('/ui/flowlog');
    }

    get items() {
        return this.runs.map((r, i) => ({
            key: `${i}`,
            flow: r.flow,
            label: LABELS[r.flow] || r.flow,
            record: r.caseNumber || r.recordId,
            steps: r.path.filter((p) => !p.startsWith('→')).join(' → ')
        }));
    }

    get isEmpty() {
        return this.runs.length === 0;
    }
}
