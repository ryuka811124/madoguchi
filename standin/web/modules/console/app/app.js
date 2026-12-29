import { LightningElement } from 'lwc';
import { get, post, SPRITE } from 'console/api';
import { listen } from 'standin/stream';

const NAV = [
    { key: 'home', label: 'ホーム', url: '/lightning/page/home', icon: 'home' },
    { key: 'cases', label: 'ケース', url: '/lightning/o/Case/list?filterName=All_Open_Cases', icon: 'case' },
    { key: 'knowledge', label: 'ナレッジ', url: '/lightning/o/Knowledge__kav/home', icon: 'knowledge' },
    { key: 'dashboard', label: 'ダッシュボード', url: '/lightning/r/Dashboard/Service_Supervisor_Dashboard/view', icon: 'dashboard' },
    { key: 'classifier', label: '分類モデル', url: '/lightning/n/Classifier_Admin', icon: 'topic', permission: 'Madoguchi_Manage_Classifier' }
];

const TOAST_ICONS = { success: 'success', error: 'error', warning: 'warning', info: 'info' };

/** Parses a console URL the way Lightning's router does. */
export function parse(pathname, search) {
    const params = new URLSearchParams(search);
    let m = pathname.match(/^\/lightning\/r\/Case\/([A-Za-z0-9]{15,18})\/view/);
    if (m) return { kind: 'record', id: m[1], nav: 'cases' };
    m = pathname.match(/^\/lightning\/r\/Knowledge__kav\/([A-Za-z0-9]{15,18})\/view/);
    if (m) return { kind: 'article', id: m[1], nav: 'knowledge' };
    m = pathname.match(/^\/lightning\/r\/Dashboard\/(\w+)\/view/);
    if (m) return { kind: 'dashboard', name: m[1], nav: 'dashboard' };
    if (pathname.startsWith('/lightning/o/Case/new')) return { kind: 'newCase', nav: 'cases' };
    if (pathname.startsWith('/lightning/o/Case/list')) return { kind: 'list', filter: params.get('filterName') || 'All_Open_Cases', nav: 'cases' };
    if (pathname.startsWith('/lightning/o/Knowledge__kav')) return { kind: 'knowledge', nav: 'knowledge' };
    if (pathname.startsWith('/lightning/n/Classifier_Admin')) return { kind: 'classifier', nav: 'classifier' };
    return { kind: 'home', nav: 'home' };
}

/**
 * The service console shell: global header (search, notifications, user), the app's
 * navigation with workspace tabs for opened cases, the page, toasts and the utility bar.
 */
export default class App extends LightningElement {
    me;
    route = parse(location.pathname, location.search);
    navUrl = { home: '/lightning/page/home' };
    recordTabs = [];
    toasts = [];
    navOpen = false;
    lastNav = 'home';
    notificationsOpen = false;
    userOpen = false;
    utility = null;
    notifications = [];
    searchText = '';
    searchResults = null;
    presence = 'Offline';

    toastSeq = 0;
    searchTimer;
    stopStream;

    connectedCallback() {
        this.loadMe();
        if (this.route.kind !== 'record') {
            this.navUrl = { ...this.navUrl, [this.route.nav]: location.pathname + location.search };
            this.lastNav = this.route.nav;
        }
        this.openTabFor(this.route);
        this.onPop = () => this.applyRoute();
        this.onNavigate = (e) => this.go(e.detail.url, e.detail.replace);
        window.addEventListener('popstate', this.onPop);
        window.addEventListener('standin:navigate', this.onNavigate);
        this.addEventListener('lightning__showtoast', (e) => this.showToast(e.detail));
        this.addEventListener('tabtitle', (e) => this.setTabTitle(e.detail));
        this.addEventListener('presencechange', (e) => {
            this.presence = e.detail;
        });
        this.onDocClick = (e) => this.interceptLink(e);
        document.addEventListener('click', this.onDocClick);
        this.stopStream = listen((event) => {
            if (event.channel === '/notifications') {
                this.me = { ...this.me, unread: (this.me ? this.me.unread : 0) + 1 };
                this.showToast({ title: event.payload.Title, message: event.payload.Body, variant: 'info', targetId: event.payload.TargetId, icon: 'notification' });
                if (this.notificationsOpen) this.loadNotifications();
            }
            if (event.channel === '/presence' && this.me && event.payload.userId === this.me.id) {
                this.presence = event.payload.status;
            }
        });
    }

    disconnectedCallback() {
        window.removeEventListener('popstate', this.onPop);
        window.removeEventListener('standin:navigate', this.onNavigate);
        document.removeEventListener('click', this.onDocClick);
        if (this.stopStream) this.stopStream();
    }

    async loadMe() {
        this.me = await get('/ui/me');
        this.presence = this.me.presence;
    }

    // ------------------------------------------------------------ routing
    interceptLink(e) {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
        const a = e.composedPath().find((n) => n.tagName === 'A' && n.getAttribute('href'));
        if (!a) return;
        const href = a.getAttribute('href');
        if (href.startsWith('/lightning/')) {
            e.preventDefault();
            this.go(href);
        }
    }

    go(url, replace) {
        if (replace) history.replaceState({}, '', url);
        else history.pushState({}, '', url);
        this.applyRoute();
    }

    applyRoute() {
        this.route = parse(location.pathname, location.search);
        if (this.route.kind !== 'record') {
            this.navUrl = { ...this.navUrl, [this.route.nav]: location.pathname + location.search };
            this.lastNav = this.route.nav;
        }
        this.openTabFor(this.route);
        this.navOpen = false;
        this.notificationsOpen = false;
        this.userOpen = false;
        this.searchResults = null;
    }

    openTabFor(route) {
        if (route.kind !== 'record') return;
        if (!this.recordTabs.some((t) => t.id === route.id)) {
            this.recordTabs = [...this.recordTabs, { id: route.id, label: '読み込み中…' }];
        }
    }

    setTabTitle(detail) {
        this.recordTabs = this.recordTabs.map((t) => (t.id === detail.id ? { ...t, label: detail.label, hint: detail.hint } : t));
    }

    // ------------------------------------------------------------ getters
    get isHome() {
        return this.route.kind === 'home';
    }
    get isList() {
        return this.route.kind === 'list';
    }
    get isRecord() {
        return this.route.kind === 'record';
    }
    get isNewCase() {
        return this.route.kind === 'newCase';
    }
    get isKnowledge() {
        return this.route.kind === 'knowledge';
    }
    get isArticle() {
        return this.route.kind === 'article';
    }
    get isDashboard() {
        return this.route.kind === 'dashboard';
    }
    get isClassifier() {
        return this.route.kind === 'classifier';
    }

    get navItems() {
        const perms = this.me ? this.me.customPermissions : [];
        return NAV.filter((n) => !n.permission || perms.includes(n.permission)).map((n) => ({
            ...n,
            href: this.navUrl[n.key] || n.url,
            icon: SPRITE.standard + n.icon,
            iconClass: `slds-icon_container slds-icon-standard-${n.icon}`,
            className: n.key === this.currentNav.key ? 'slds-dropdown__item slds-is-selected' : 'slds-dropdown__item'
        }));
    }

    get currentNav() {
        const key = this.route.kind === 'record' ? this.lastNav : this.route.nav;
        return NAV.find((n) => n.key === key) || NAV[0];
    }

    get navTab() {
        const n = this.currentNav;
        return {
            label: n.label,
            href: this.navUrl[n.key] || n.url,
            icon: SPRITE.standard + n.icon,
            iconClass: `slds-icon_container slds-icon-standard-${n.icon}`,
            className: this.route.kind === 'record' ? 'ws-tab' : 'ws-tab ws-tab_active'
        };
    }

    get tabs() {
        return this.recordTabs.map((t) => ({
            ...t,
            href: `/lightning/r/Case/${t.id}/view`,
            className: this.route.kind === 'record' && this.route.id === t.id ? 'ws-tab ws-tab_active' : 'ws-tab',
            closeLabel: `${t.label} を閉じる`
        }));
    }

    get userName() {
        return this.me ? this.me.name : '';
    }
    get userInitial() {
        return this.me ? this.me.name.slice(0, 1) : '';
    }
    get userTitle() {
        return this.me ? this.me.title : '';
    }
    get unread() {
        return this.me ? this.me.unread : 0;
    }
    get hasUnread() {
        return this.unread > 0;
    }
    get notificationItems() {
        return this.notifications.map((n) => ({ ...n, className: n.read ? 'nt-item' : 'nt-item nt-item_unread' }));
    }
    get hasNotifications() {
        return this.notifications.length > 0;
    }
    get dashboardName() {
        return this.route.name;
    }
    get recordId() {
        return this.route.id;
    }
    get listFilter() {
        return this.route.filter;
    }
    get homeDashboard() {
        return this.me && this.me.customPermissions.includes('Madoguchi_Manage_Classifier') ? 'Service_Supervisor_Dashboard' : 'Service_Agent_Dashboard';
    }
    get loaded() {
        return !!this.me;
    }

    // ------------------------------------------------------------ header
    get navMenuClass() {
        return this.navOpen ? 'slds-dropdown-trigger slds-dropdown-trigger_click slds-is-open' : 'slds-dropdown-trigger slds-dropdown-trigger_click';
    }

    toggleNav() {
        this.navOpen = !this.navOpen;
    }

    closeTab(e) {
        e.preventDefault();
        e.stopPropagation();
        const id = e.currentTarget.dataset.id;
        this.recordTabs = this.recordTabs.filter((t) => t.id !== id);
        if (this.route.kind === 'record' && this.route.id === id) this.go(this.navTab.href);
    }

    async toggleNotifications() {
        this.notificationsOpen = !this.notificationsOpen;
        this.userOpen = false;
        if (this.notificationsOpen) await this.loadNotifications();
    }

    async loadNotifications() {
        this.notifications = await get('/ui/notifications');
    }

    async openNotification(e) {
        const n = this.notifications.find((x) => x.id === e.currentTarget.dataset.id);
        const res = await post('/ui/notifications', { ids: [n.id] });
        this.me = { ...this.me, unread: res.unread };
        if (n.targetId) this.go(`/lightning/r/Case/${n.targetId}/view`);
        this.notificationsOpen = false;
    }

    async markAllRead() {
        const res = await post('/ui/notifications', { ids: 'all' });
        this.me = { ...this.me, unread: res.unread };
        await this.loadNotifications();
    }

    toggleUser() {
        this.userOpen = !this.userOpen;
        this.notificationsOpen = false;
    }

    handleSearch(e) {
        this.searchText = e.target.value;
        clearTimeout(this.searchTimer);
        if (!this.searchText.trim()) {
            this.searchResults = null;
            return;
        }
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.searchTimer = setTimeout(async () => {
            this.searchResults = await get(`/ui/search?q=${encodeURIComponent(this.searchText)}`);
        }, 250);
    }

    get hasSearchResults() {
        return !!this.searchResults;
    }
    get searchCases() {
        return this.searchResults.cases.map((c) => ({ ...c, href: `/lightning/r/Case/${c.id}/view` }));
    }
    get searchArticles() {
        return this.searchResults.articles.map((a) => ({ ...a, href: `/lightning/r/Knowledge__kav/${a.id}/view` }));
    }
    get searchEmpty() {
        return this.searchResults && this.searchResults.cases.length === 0 && this.searchResults.articles.length === 0;
    }

    // ------------------------------------------------------------ toasts
    showToast(t) {
        const id = ++this.toastSeq;
        const variant = t.variant || 'info';
        const toast = {
            id,
            title: t.title,
            message: t.message,
            targetId: t.targetId,
            className: `slds-notify slds-notify_toast slds-theme_${variant} tst-toast`,
            icon: SPRITE.utility + (t.icon || TOAST_ICONS[variant] || 'info')
        };
        this.toasts = [...this.toasts, toast];
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => this.dismiss(id), t.targetId ? 9000 : 4500);
    }

    dismiss(id) {
        this.toasts = this.toasts.filter((t) => t.id !== id);
    }

    closeToast(e) {
        this.dismiss(Number(e.currentTarget.dataset.id));
    }

    openToastTarget(e) {
        const t = this.toasts.find((x) => x.id === Number(e.currentTarget.dataset.id));
        if (t && t.targetId) this.go(`/lightning/r/Case/${t.targetId}/view`);
        this.dismiss(t.id);
    }

    // ------------------------------------------------------------ utility bar
    get omniOpen() {
        return this.utility === 'omni';
    }
    get flowsOpen() {
        return this.utility === 'flows';
    }
    get omniClass() {
        return this.utility === 'omni' ? 'ub-item ub-item_open' : 'ub-item';
    }
    get flowsClass() {
        return this.utility === 'flows' ? 'ub-item ub-item_open' : 'ub-item';
    }
    get presenceLabel() {
        if (!this.me) return '';
        const s = this.me.presenceStatuses.find((x) => x.developerName === this.presence);
        return s ? s.label : 'オフライン';
    }
    get presenceDot() {
        return `ub-dot ub-dot_${this.presence.toLowerCase()}`;
    }

    toggleUtility(e) {
        const key = e.currentTarget.dataset.key;
        this.utility = this.utility === key ? null : key;
    }

    closeUtility() {
        this.utility = null;
    }
}
