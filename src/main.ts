import { startApp } from './app/app';
import './ui/styles.css';

const root = document.querySelector<HTMLElement>('#app');
if (root) startApp(root);
