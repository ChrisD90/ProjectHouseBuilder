// Page stylesheets, loaded eagerly in the order they had before pages were lazy loaded.
// Lazy chunks would otherwise append their CSS after style.css, page-headers.css and
// ui-density.css, and change which of two equally specific rules wins.
// Pages still import their own stylesheet; Vite keeps one copy, here in the entry.
import './general-assistant.css';
import './work.css';
import './receipt-page.css';
import './document-cards.css';
import './master-data.css';
import './glossary.css';
import './companion.css';
import './tile-planner.css';
import './rooms.css';
import './workshop-quick-access.css';
import './project-calendar.css';
import './dashboard.css';
import './finance-scenarios.css';
import './time-tracking.css';
import './self-work.css';
import './document-inbox.css';
import './photos.css';
