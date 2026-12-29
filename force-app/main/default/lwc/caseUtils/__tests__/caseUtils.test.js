import { formatRemaining, elapsedPercent, slaTone, confidenceTone, sentimentLabel, errorMessage, relativeTime } from 'c/caseUtils';

const MIN = 60 * 1000;

describe('c-case-utils', () => {
    it('formats time left as hours and minutes, then minutes and seconds under ten minutes', () => {
        expect(formatRemaining(65 * MIN)).toBe('1時間05分');
        expect(formatRemaining(12 * MIN + 30 * 1000)).toBe('12分');
        expect(formatRemaining(8 * MIN + 5 * 1000)).toBe('8分05秒');
        expect(formatRemaining(0)).toBe('0分00秒');
    });

    it('says how late a passed target is', () => {
        expect(formatRemaining(-3 * MIN - 20 * 1000)).toBe('3分超過');
        expect(formatRemaining(-(2 * 60 + 1) * MIN)).toBe('2時間01分超過');
    });

    it('clamps the used share of the SLA window to 0–100', () => {
        expect(elapsedPercent(0, 100, 25)).toBe(25);
        expect(elapsedPercent(0, 100, 150)).toBe(100);
        expect(elapsedPercent(0, 100, -10)).toBe(0);
        expect(elapsedPercent(100, 100, 100)).toBe(100);
    });

    it('maps SLA status and confidence to SLDS themes', () => {
        expect(slaTone('On_Track')).toBe('success');
        expect(slaTone('Warning')).toBe('warning');
        expect(slaTone('Violated')).toBe('error');
        expect(slaTone('Unknown')).toBe('default');
        expect(confidenceTone(92)).toBe('success');
        expect(confidenceTone(65)).toBe('warning');
        expect(confidenceTone(40)).toBe('error');
        expect(confidenceTone(null)).toBe('default');
    });

    it('describes sentiment in words', () => {
        expect(sentimentLabel(-1)).toBe('強い不満');
        expect(sentimentLabel(-0.2)).toBe('やや不満');
        expect(sentimentLabel(0)).toBe('中立');
        expect(sentimentLabel(0.6)).toBe('好意的');
        expect(sentimentLabel(undefined)).toBe('—');
    });

    it('reads AuraHandledException, page errors and plain errors', () => {
        expect(errorMessage({ body: { message: '権限がありません' } })).toBe('権限がありません');
        expect(errorMessage({ body: [{ message: 'a' }, { message: 'b' }] })).toBe('a, b');
        expect(errorMessage(new Error('x'))).toBe('x');
        expect(errorMessage(null)).toBe('');
    });

    it('gives relative times for the timeline', () => {
        const now = Date.parse('2026-12-30T10:00:00Z');
        expect(relativeTime('2026-12-30T09:59:40Z', now)).toBe('たった今');
        expect(relativeTime('2026-12-30T09:45:00Z', now)).toBe('15分前');
        expect(relativeTime('2026-12-30T07:00:00Z', now)).toBe('3時間前');
    });
});
