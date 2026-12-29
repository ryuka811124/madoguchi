/**
 * Stand-in for lightning/messageService (Lightning Message Service) within one page:
 * publish / subscribe / unsubscribe on a message channel, and the MessageContext wire adapter.
 */
const bus = new EventTarget();
export const APPLICATION_SCOPE = Symbol('APPLICATION_SCOPE');

export class MessageContext {
    constructor(dataCallback) {
        this.dataCallback = dataCallback;
    }
    connect() {
        this.dataCallback({ scope: 'active' });
    }
    disconnect() {}
    update() {}
}

export function publish(context, channel, message) {
    bus.dispatchEvent(new CustomEvent(channel.channel, { detail: message }));
}

export function subscribe(context, channel, listener) {
    const handler = (e) => listener(e.detail);
    bus.addEventListener(channel.channel, handler);
    return { channel: channel.channel, handler };
}

export function unsubscribe(subscription) {
    if (subscription) bus.removeEventListener(subscription.channel, subscription.handler);
}

export function createMessageContext() {
    return {};
}

export function releaseMessageContext() {}
