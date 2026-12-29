import { LightningElement, api, wire } from 'lwc';
import { publish, MessageContext } from 'lightning/messageService';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import KNOWLEDGE_INSERT from '@salesforce/messageChannel/Knowledge_Insert__c';
import getSuggestedArticles from '@salesforce/apex/CaseConsoleController.getSuggestedArticles';
import attachArticle from '@salesforce/apex/CaseConsoleController.attachArticle';
import { errorMessage } from 'c/caseUtils';

/**
 * Knowledge articles that match the case (KnowledgeService: word overlap plus a bonus
 * for the case's category). "返信に挿入" puts the answer into the reply composer.
 */
export default class KnowledgeSuggestions extends LightningElement {
    @api recordId;

    @wire(MessageContext) messageContext;

    articles = [];
    error;
    loaded = false;
    openId;

    connectedCallback() {
        this.load();
    }

    async load() {
        try {
            this.articles = await getSuggestedArticles({ caseId: this.recordId });
            this.error = undefined;
        } catch (e) {
            this.error = errorMessage(e);
        } finally {
            this.loaded = true;
        }
    }

    get items() {
        return this.articles.map((a) => ({
            ...a,
            scoreText: `一致度 ${Math.round(a.score)}`,
            open: a.id === this.openId,
            toggleLabel: a.id === this.openId ? '閉じる' : '回答を見る'
        }));
    }

    get isEmpty() {
        return this.loaded && this.articles.length === 0;
    }

    toggle(event) {
        const id = event.currentTarget.dataset.id;
        this.openId = this.openId === id ? undefined : id;
    }

    insert(event) {
        const article = this.articles.find((a) => a.id === event.currentTarget.dataset.id);
        publish(this.messageContext, KNOWLEDGE_INSERT, { recordId: this.recordId, title: article.title, body: article.answer });
        this.dispatchEvent(new ShowToastEvent({ title: '返信に挿入しました', message: article.title, variant: 'success' }));
    }

    async attach(event) {
        const id = event.currentTarget.dataset.id;
        const article = this.articles.find((a) => a.id === id);
        try {
            await attachArticle({ caseId: this.recordId, knowledgeArticleId: article.knowledgeArticleId });
            this.articles = this.articles.map((a) => (a.id === id ? { ...a, attached: true } : a));
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: '添付できません', message: errorMessage(e), variant: 'error' }));
        }
    }
}
