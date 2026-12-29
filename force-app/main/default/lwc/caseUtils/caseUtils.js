/**
 * Shared helpers for the case components: SLA countdowns, tones for badges and bars,
 * Japan-time formatting and Apex error messages.
 */
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const dateTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
});

/**
 * Time left until an SLA target, as an agent reads it: "1時間05分", "8分12秒",
 * or "12分超過" once the target has passed.
 */
export function formatRemaining(ms) {
    const late = ms < 0;
    const abs = Math.abs(ms);
    const hours = Math.floor(abs / HOUR);
    const minutes = Math.floor((abs % HOUR) / MINUTE);
    const seconds = Math.floor((abs % MINUTE) / 1000);
    let text;
    if (hours > 0) {
        text = `${hours}時間${String(minutes).padStart(2, '0')}分`;
    } else if (minutes >= 10 || late) {
        text = `${minutes}分`;
    } else {
        text = `${minutes}分${String(seconds).padStart(2, '0')}秒`;
    }
    return late ? `${text}超過` : text;
}

/** How much of the SLA window is used up, 0–100. */
export function elapsedPercent(start, target, now) {
    const total = target - start;
    if (total <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round(((now - start) / total) * 100)));
}

const SLA_TONE = {
    On_Track: 'success',
    Warning: 'warning',
    Violated: 'error',
    Met: 'success'
};

/** SLDS theme for an SLA status (badge, progress bar). */
export function slaTone(status) {
    return SLA_TONE[status] || 'default';
}

/** Theme for a classification confidence (percent). */
export function confidenceTone(confidence) {
    if (confidence === null || confidence === undefined) return 'default';
    if (confidence >= 80) return 'success';
    if (confidence >= 60) return 'warning';
    return 'error';
}

/** Sentiment −1…1 as words for the agent. */
export function sentimentLabel(score) {
    if (score === null || score === undefined) return '—';
    if (score <= -0.5) return '強い不満';
    if (score < 0) return 'やや不満';
    if (score > 0.3) return '好意的';
    return '中立';
}

export function formatDateTime(iso) {
    return iso ? dateTime.format(new Date(iso)) : '';
}

/** "3分前" style time for timelines. */
export function relativeTime(iso, now = Date.now()) {
    const diff = now - new Date(iso).getTime();
    if (diff < MINUTE) return 'たった今';
    if (diff < HOUR) return `${Math.floor(diff / MINUTE)}分前`;
    if (diff < 24 * HOUR) return `${Math.floor(diff / HOUR)}時間前`;
    return formatDateTime(iso);
}

/** The message of an Apex error (AuraHandledException) or any thrown value. */
export function errorMessage(error) {
    if (!error) return '';
    if (Array.isArray(error.body)) return error.body.map((e) => e.message).join(', ');
    if (error.body && typeof error.body.message === 'string') return error.body.message;
    return error.message || String(error);
}
