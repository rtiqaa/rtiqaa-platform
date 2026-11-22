import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerRtiqaServiceWorker } from './pwa/registerServiceWorker';
import { registerWebsitePerformanceDiagnostics } from './pwa/performanceDiagnostics';

registerRtiqaServiceWorker();
registerWebsitePerformanceDiagnostics();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
