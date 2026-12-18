// /js/components.js - Single Entry Point for Web Components, Drawers & Global Session Initialization
import { appAlertModal } from '/js/components/appAlertModal.js';
import { appHeader } from '/js/components/appHeader.js';
import { appFooter } from '/js/components/appFooter.js';

import { initAuth } from '/js/auth.js';
import { setupCartDrawer } from '/js/modules/cartDrawer.js';
import { setupRequisitionDrawer } from '/js/modules/requisitionDrawer.js';

document.addEventListener('DOMContentLoaded', () => {
    setupCartDrawer();
    setupRequisitionDrawer();
    initAuth();
});

export {
    appAlertModal,
    appHeader,
    appFooter
};