import { createRoot } from 'react-dom/client';
import App from './App';
import { FloatingAssistantApp } from './floating-assistant/floating-assistant-app';

const container = document.getElementById('root') as HTMLElement;
const root = createRoot(container);
const isFloatingAssistant =
  new URLSearchParams(window.location.search).get('view') ===
  'floating-assistant';

root.render(isFloatingAssistant ? <FloatingAssistantApp /> : <App />);
