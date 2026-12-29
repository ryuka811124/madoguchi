import { LightningElement, api } from 'lwc';
import { get, clock } from 'console/api';

/** Categorical slots in fixed order: a category keeps its colour whatever the filter. */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const GROUP_ORDER = {
    Category__c: ['Product_Defect', 'Order_Delivery', 'Billing', 'How_To', 'Repair_Warranty', 'Membership'],
    Origin: ['Web', 'Email', 'Phone', 'Chat', 'API']
};
const BAR_W = 300;
const BAR_H = 150;
const R = 54;
const C = 2 * Math.PI * R;

function colorFor(groupField, key, index) {
    const order = GROUP_ORDER[groupField];
    const i = order ? order.indexOf(key) : index;
    return SERIES[(i < 0 ? index : i) % SERIES.length];
}

function polar(cx, cy, r, deg) {
    const rad = ((deg - 180) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function arc(cx, cy, r, from, to) {
    const [x1, y1] = polar(cx, cy, r, from);
    const [x2, y2] = polar(cx, cy, r, to);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/**
 * Renders a dashboard from its metadata (dashboards/Service_Dashboards): the grid
 * layout and each component's report result, as the stand-in org computes them.
 */
export default class Dashboard extends LightningElement {
    @api name;
    @api standalone = false;

    data;
    error;
    refreshedAt;
    busy = false;

    connectedCallback() {
        this.load();
    }

    @api
    async load() {
        this.busy = true;
        try {
            this.data = await get(`/ui/dashboard/${this.name}`);
            this.refreshedAt = clock();
            this.error = undefined;
        } catch (e) {
            this.error = e.message;
        } finally {
            this.busy = false;
        }
    }

    get loaded() {
        return !!this.data;
    }

    get gridStyle() {
        return `grid-template-columns: repeat(${this.data.columns}, 1fr);`;
    }

    get components() {
        return this.data.components.map((c, i) => {
            const style = `grid-column: ${c.col + 1} / span ${c.colSpan}; grid-row: ${c.row / 6 + 1};`;
            const base = { key: `${i}`, title: c.title, style, isMetric: c.type === 'Metric', isBar: c.type === 'Bar', isDonut: c.type === 'Donut', isGauge: c.type === 'Gauge' };
            if (c.type === 'Metric') return { ...base, value: c.value === null ? '—' : String(c.value) };
            if (c.type === 'Bar') return { ...base, ...this.bar(c) };
            if (c.type === 'Donut') return { ...base, ...this.donut(c) };
            return { ...base, ...this.gauge(c) };
        });
    }

    groupField(c) {
        return c.report.includes('Category') ? 'Category__c' : c.report.includes('Origin') ? 'Origin' : 'Priority';
    }

    bar(c) {
        const groups = c.groups || [];
        const max = Math.max(1, ...groups.map((g) => g.count));
        const step = groups.length ? BAR_W / groups.length : BAR_W;
        const width = Math.min(44, step * 0.55);
        const priority = this.groupField(c) === 'Priority';
        const bars = groups.map((g, i) => {
            const h = Math.max(2, (g.count / max) * (BAR_H - 24));
            const x = i * step + (step - width) / 2;
            const y = BAR_H - h;
            return {
                key: g.key || 'none',
                x: x.toFixed(1),
                y: y.toFixed(1),
                w: width.toFixed(1),
                h: h.toFixed(1),
                labelX: (x + width / 2).toFixed(1),
                valueY: (y - 6).toFixed(1),
                label: g.label,
                count: g.count,
                fill: priority ? SERIES[0] : colorFor(this.groupField(c), g.key, i),
                tip: `${g.label}: ${g.count} 件`
            };
        });
        const horizontal = groups.length > 4;
        const rows = groups.map((g, i) => ({
            key: g.key || 'none',
            label: g.label,
            count: g.count,
            barStyle: `width: ${Math.max(1.5, (g.count / max) * 100)}%; background: ${bars[i].fill}`,
            tip: bars[i].tip
        }));
        return { bars, rows, horizontal, vertical: !horizontal, viewBox: `0 0 ${BAR_W} ${BAR_H + 22}`, baseY: BAR_H, empty: groups.length === 0, axisLabelY: BAR_H + 16 };
    }

    donut(c) {
        const groups = c.groups || [];
        const total = groups.reduce((a, g) => a + g.count, 0);
        let offset = 0;
        const gap = groups.length > 1 ? 2 : 0;
        const slices = groups.map((g, i) => {
            const len = total ? (g.count / total) * C : 0;
            const slice = {
                key: g.key || 'none',
                color: colorFor(this.groupField(c), g.key, i),
                dash: `${Math.max(0, len - gap).toFixed(2)} ${(C - Math.max(0, len - gap)).toFixed(2)}`,
                offset: (-offset).toFixed(2),
                label: g.label,
                count: g.count,
                swatch: `background:${colorFor(this.groupField(c), g.key, i)}`,
                tip: `${g.label}: ${g.count} 件`
            };
            offset += len;
            return slice;
        });
        return { slices, total, empty: total === 0 };
    }

    gauge(c) {
        const g = c.gauge;
        const span = g.max - g.min || 1;
        const deg = (v) => (Math.min(g.max, Math.max(g.min, v)) - g.min) / span * 180;
        const bands = [
            { key: 'low', d: arc(100, 100, 74, 0, deg(g.break1)), color: g.low },
            { key: 'mid', d: arc(100, 100, 74, deg(g.break1), deg(g.break2)), color: g.mid },
            { key: 'high', d: arc(100, 100, 74, deg(g.break2), 180), color: g.high }
        ];
        const has = c.value !== null && c.value !== undefined;
        const angle = has ? deg(c.value) : 0;
        const [nx, ny] = polar(100, 100, 62, angle);
        return {
            bands,
            needle: `M 100 100 L ${nx.toFixed(1)} ${ny.toFixed(1)}`,
            value: has ? c.value.toFixed(g.decimals) : '—',
            min: String(g.min),
            max: String(g.max),
            hasValue: has
        };
    }

    handleRefresh() {
        this.load();
    }
}
