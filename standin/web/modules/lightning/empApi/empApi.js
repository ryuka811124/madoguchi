/**
 * Stand-in for lightning/empApi: the same subscribe/unsubscribe API, delivering the
 * org's platform events in the CometD message shape ({ channel, data: { payload, event } }).
 */
import { listen } from 'standin/stream';

let nextId = 0;
const subscriptions = new Map();
const errorHandlers = new Set();

export function subscribe(channel, replay, callback) {
    const id = ++nextId;
    const stop = listen((event, replayId) => {
        if (event.channel !== channel) return;
        try {
            callback({ channel, data: { schema: channel, payload: event.payload, event: { replayId } } });
        } catch (e) {
            for (const h of errorHandlers) h(e);
        }
    });
    subscriptions.set(id, stop);
    return Promise.resolve({ id, channel, replayId: replay });
}

export function unsubscribe(subscription, callback) {
    const stop = subscription && subscriptions.get(subscription.id);
    if (stop) {
        stop();
        subscriptions.delete(subscription.id);
    }
    if (callback) callback({ successful: true });
    return Promise.resolve(true);
}

export function onError(handler) {
    errorHandlers.add(handler);
}

export function setDebugFlag() {
    return Promise.resolve(true);
}

export function isEmpEnabled() {
    return Promise.resolve(true);
}
