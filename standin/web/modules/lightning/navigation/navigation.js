/**
 * Stand-in for lightning/navigation: NavigationMixin hands page references to the
 * console or site shell; CurrentPageReference reports the current URL's state.
 */
const Navigate = Symbol('Navigate');
const GenerateUrl = Symbol('GenerateUrl');

export function pageUrl(pageRef) {
    const a = pageRef.attributes || {};
    if (pageRef.type === 'standard__recordPage') return `/lightning/r/${a.objectApiName || 'Case'}/${a.recordId}/${a.actionName || 'view'}`;
    if (pageRef.type === 'standard__objectPage') return `/lightning/o/${a.objectApiName}/${a.actionName || 'home'}`;
    if (pageRef.type === 'standard__navItemPage') return `/lightning/n/${a.apiName}`;
    if (pageRef.type === 'comm__namedPage') return `/s/${a.name === 'Home' ? '' : a.name}`;
    return '/';
}

export function NavigationMixin(Base) {
    return class extends Base {
        [Navigate](pageRef, replace) {
            window.dispatchEvent(new CustomEvent('standin:navigate', { detail: { url: pageUrl(pageRef), replace: !!replace } }));
        }
        [GenerateUrl](pageRef) {
            return Promise.resolve(pageUrl(pageRef));
        }
    };
}
NavigationMixin.Navigate = Navigate;
NavigationMixin.GenerateUrl = GenerateUrl;

function current() {
    return {
        type: 'comm__namedPage',
        attributes: { name: location.pathname },
        state: Object.fromEntries(new URLSearchParams(location.search))
    };
}

export class CurrentPageReference {
    constructor(dataCallback) {
        this.dataCallback = dataCallback;
        this.onChange = () => this.dataCallback(current());
    }
    connect() {
        window.addEventListener('popstate', this.onChange);
        window.addEventListener('standin:location', this.onChange);
        this.dataCallback(current());
    }
    disconnect() {
        window.removeEventListener('popstate', this.onChange);
        window.removeEventListener('standin:location', this.onChange);
    }
    update() {}
}
