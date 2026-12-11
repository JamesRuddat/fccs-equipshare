// /js/components.js - Single Entry Point for Web Components, Drawers & Global Session Initialization
import { AppAlertModal } from '/js/components/AppAlertModal.js';
import { AppHeader } from '/js/components/AppHeader.js';
import { AppFooter } from '/js/components/AppFooter.js';

import { initAuth } from '/js/auth.js';
import { setupCartDrawer } from '/js/modules/cartDrawer.js';
import { setupRequisitionDrawer } from '/js/modules/requisitionDrawer.js';

document.addEventListener('DOMContentLoaded', () => {
    setupCartDrawer();
    setupRequisitionDrawer();
    initAuth();
});

export {
    AppAlertModal,
    AppHeader,
    AppFooter
};