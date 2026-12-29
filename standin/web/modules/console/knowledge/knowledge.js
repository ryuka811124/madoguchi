import { LightningElement, api } from 'lwc';
import { get } from 'console/api';

/** Knowledge: published articles with search, and one article's answer. */
export default class Knowledge extends LightningElement {
    @api
    get articleId() {
        return this._id;
    }
    set articleId(value) {
        this._id = value;
        if (value) this.loadArticle();
    }

    _id;
    articles = [];
    article;
    q = '';
    timer;

    connectedCallback() {
        if (!this._id) this.loadList();
    }

    async loadList() {
        this.articles = await get(`/ui/knowledge?q=${encodeURIComponent(this.q)}`);
    }

    async loadArticle() {
        this.article = await get(`/ui/knowledge/${this._id}`);
    }

    get isArticle() {
        return !!this._id;
    }

    get items() {
        return this.articles.map((a) => ({ ...a, href: `/lightning/r/Knowledge__kav/${a.id}/view` }));
    }

    handleSearch(e) {
        this.q = e.target.value;
        clearTimeout(this.timer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.timer = setTimeout(() => this.loadList(), 250);
    }

    renderedCallback() {
        const box = this.template.querySelector('.kn-body');
        if (box && this.article && box.dataset.id !== this.article.id) {
            // the answer is rich text from Knowledge__kav.Answer__c (written by the support team)
            // eslint-disable-next-line @lwc/lwc/no-inner-html
            box.innerHTML = this.article.answerHtml;
            box.dataset.id = this.article.id;
        }
    }
}
