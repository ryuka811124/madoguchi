/**
 * One server-sent-events connection to the stand-in org (/cometd) shared by every
 * subscriber: Case_Update__e platform events, the user's notifications, presence.
 */
const listeners = new Set();
let source;
let replayId = 0;

function open() {
    if (source) return;
    source = new EventSource('/cometd');
    source.onmessage = (e) => {
        const event = JSON.parse(e.data);
        replayId += 1;
        for (const l of listeners) l(event, replayId);
    };
}

export function listen(fn) {
    open();
    listeners.add(fn);
    return () => listeners.delete(fn);
}
