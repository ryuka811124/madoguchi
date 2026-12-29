import '@lwc/synthetic-shadow';
import { createElement } from 'lwc';
import App from 'console/app';

document.getElementById('root').appendChild(createElement('console-app', { is: App }));
