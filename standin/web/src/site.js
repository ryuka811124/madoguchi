import '@lwc/synthetic-shadow';
import { createElement } from 'lwc';
import App from 'site/app';

document.getElementById('root').appendChild(createElement('site-app', { is: App }));
