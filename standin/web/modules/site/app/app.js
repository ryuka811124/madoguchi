import { LightningElement } from 'lwc';

/** The customer support site (Experience Cloud page layout): header, the page's component, footer. */
export default class SiteApp extends LightningElement {
    path = location.pathname;

    connectedCallback() {
        this.onPop = () => {
            this.path = location.pathname;
        };
        window.addEventListener('popstate', this.onPop);
        this.onNavigate = (e) => this.go(e.detail.url);
        window.addEventListener('standin:navigate', this.onNavigate);
        this.onClick = (e) => {
            const a = e.composedPath().find((n) => n.tagName === 'A' && n.getAttribute('href'));
            if (!a || e.defaultPrevented) return;
            const href = a.getAttribute('href');
            if (href.startsWith('/s')) {
                e.preventDefault();
                this.go(href);
            }
        };
        document.addEventListener('click', this.onClick);
    }

    disconnectedCallback() {
        window.removeEventListener('popstate', this.onPop);
        window.removeEventListener('standin:navigate', this.onNavigate);
        document.removeEventListener('click', this.onClick);
    }

    go(url) {
        history.pushState({}, '', url);
        this.path = location.pathname;
        window.dispatchEvent(new CustomEvent('standin:location'));
        window.scrollTo(0, 0);
    }

    get isStatus() {
        return this.path.startsWith('/s/status');
    }
    get isSurvey() {
        return this.path.startsWith('/s/survey');
    }
    get isHome() {
        return !this.isStatus && !this.isSurvey;
    }
    get homeClass() {
        return this.isHome ? 'st-nav__link st-nav__link_on' : 'st-nav__link';
    }
    get statusClass() {
        return this.isStatus ? 'st-nav__link st-nav__link_on' : 'st-nav__link';
    }
}
