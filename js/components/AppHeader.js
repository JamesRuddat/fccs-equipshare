// /js/components/AppHeader.js - Smooth Role-Aware Navigation Header Shell (Pure CSS)
import { AppState } from '/js/state.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';

const PARTIALS_STORAGE_KEY = 'Equipshare_partials_v3';

const PartialCache = (() => {
    try {
        const cached = sessionStorage.getItem(PARTIALS_STORAGE_KEY);
        if (cached) {
            const parsed = JSON.parse(cached);
            return {
                cart: parsed.cart || null,
                requisition: parsed.requisition || null,
                auth: parsed.auth || null,
                fetchPromise: null
            };
        }
    } catch { /* ignore storage errors */ }
    return { cart: null, requisition: null, auth: null, fetchPromise: null };
})();

class AppHeader extends HTMLElement {
    constructor() {
        super();
        this._hasStateListener = false;
    }

    connectedCallback() {
        this.renderShell();
        this.setupAuthAndNavListeners();

        if (!this._hasStateListener) {
            window.addEventListener('user-state-changed', () => this.updateUserNavState());
            window.addEventListener('cart-updated', () => this.syncBadges());
            window.addEventListener('requisition-updated', () => this.syncBadges());
            this._hasStateListener = true;
        }

        this.updateUserNavState();
        this.loadPartials();
    }

    getCartCount() {
        return (AppState.cart || []).reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
    }

    getRequisitionCount() {
        return (AppState.requisition || []).reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
    }

    syncBadges() {
        const cartBadge = this.querySelector('#cart-badge');
        const reqBadge = this.querySelector('#requisition-badge');
        if (cartBadge) cartBadge.textContent = this.getCartCount();
        if (reqBadge) reqBadge.textContent = this.getRequisitionCount();
    }

    async fetchPartials() {
        if (PartialCache.cart !== null && PartialCache.requisition !== null && PartialCache.auth !== null) {
            return PartialCache;
        }
        if (PartialCache.fetchPromise) return PartialCache.fetchPromise;

        const fetchPartial = async (path) => {
            try {
                const res = await fetch(path);
                if (!res.ok) return '';
                const text = await res.text();
                return text.trim().startsWith('<') ? text : '';
            } catch {
                return '';
            }
        };

        PartialCache.fetchPromise = Promise.all([
            fetchPartial('/partials/cart-drawer.html'),
            fetchPartial('/partials/requisition-drawer.html'),
            fetchPartial('/partials/auth-modal.html')
        ]).then(([cartHtml, requisitionHtml, authHtml]) => {
            PartialCache.cart = cartHtml;
            PartialCache.requisition = requisitionHtml;
            PartialCache.auth = authHtml;

            try {
                sessionStorage.setItem(PARTIALS_STORAGE_KEY, JSON.stringify({
                    cart: cartHtml,
                    requisition: requisitionHtml,
                    auth: authHtml
                }));
            } catch { /* ignore quota errors */ }

            return PartialCache;
        });

        return PartialCache.fetchPromise;
    }

    async loadPartials() {
        const partials = await this.fetchPartials();

        let container = this.querySelector('#partials-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'partials-container';
            this.appendChild(container);
        }

        container.innerHTML = (partials.cart || '') + (partials.requisition || '') + (partials.auth || '');
        this.setupAuthAndNavListeners();
        this.syncBadges();
        this.startGuestSignupPromptTimer();
    }

    getDesktopDynamicLinksHtml(user, canCheckOut, canManageSupply) {
        return `
            ${canCheckOut ? `
                <a href="/pages/return.html" class="site-nav__link">
                    <i class="fa-solid fa-rotate-left"></i>Check-In
                </a>
            ` : ''}
            ${canManageSupply ? `
                <a href="/pages/supply.html" class="site-nav__link">
                    <i class="fa-solid fa-list-check"></i>Supply
                </a>
                <a href="/pages/members.html" class="site-nav__link">
                    <i class="fa-solid fa-users"></i>Members
                </a>
            ` : ''}
            ${user ? `
                <a href="/pages/profile.html" class="site-nav__link">
                    <i class="fa-solid fa-user"></i>Profile
                </a>
            ` : ''}
        `;
    }

    getMobileDynamicLinksHtml(user, canCheckOut, canManageSupply) {
        return `
            ${canCheckOut ? `
                <a href="/pages/return.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-rotate-left"></i> Check-In
                </a>
            ` : ''}
            ${canManageSupply ? `
                <a href="/pages/supply.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-list-check"></i> Supply
                </a>
                <a href="/pages/members.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-users"></i> Members
                </a>
            ` : ''}
            ${user ? `
                <a href="/pages/profile.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-user"></i> My Profile &amp; Gear
                </a>
            ` : ''}
        `;
    }

    renderShell() {
        const user = AppState.currentUser;
        const userRole = (user?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');

        const canManageSupply = hasPermission(userRole, PERMISSIONS.MANAGE_SUPPLY);
        const canCheckOut = hasPermission(userRole, PERMISSIONS.CHECK_OUT_ITEMS);

        const cartCount = this.getCartCount();
        const reqCount = this.getRequisitionCount();

        this.innerHTML = `
            <header class="site-header no-print">
                <div class="site-header__inner">
                    <div class="site-header__bar">
                        <a href="/pages/catalog.html" class="site-brand">
                            <img src="/assets/WI055 White Emblem.png" alt="Logo" class="site-brand__logo">
                            <div>
                                <span class="site-brand__title">EQUIP<span>SHARE</span></span>
                                <span class="site-brand__subtitle">Supply &amp; Logistics</span>
                            </div>
                        </a>

                        <nav class="site-nav" aria-label="Primary navigation">
                            <a href="/pages/catalog.html" class="site-nav__link">
                                <i class="fa-solid fa-store"></i>Catalog
                            </a>

                            <a href="/pages/vendors.html" class="site-nav__link">
                                <i class="fa-solid fa-tags"></i>Vendors
                            </a>

                            <div id="nav-dynamic-links" class="site-nav__group">
                                ${this.getDesktopDynamicLinksHtml(user, canCheckOut, canManageSupply)}
                            </div>
                        </nav>

                        <div class="site-actions">
                            <div id="requisition-btn-wrapper">
                                ${canCheckOut ? `
                                    <button id="btn-requisition-toggle" class="header-icon-btn" title="Booster Requisition List">
                                        <i class="fa-solid fa-truck-ramp-box header-icon-btn__icon--amber"></i>
                                        <span id="requisition-badge" class="header-badge header-badge--amber">${reqCount}</span>
                                    </button>
                                ` : ''}
                            </div>

                            <button id="btn-cart-toggle" class="header-icon-btn" title="Supply Cart">
                                <i class="fa-solid fa-basket-shopping"></i>
                                <span id="cart-badge" class="header-badge header-badge--brand">${cartCount}</span>
                            </button>

                            <div id="user-nav-container" class="header-user-slot">
                                ${this.getUserNavContent(user)}
                            </div>

                            <label for="mobile-menu-check" id="btn-toggle-mobile-menu" class="menuButton" aria-label="Toggle Menu">
                                <input id="mobile-menu-check" type="checkbox">
                                <span class="top"></span>
                                <span class="mid"></span>
                                <span class="bot"></span>
                            </label>
                        </div>
                    </div>
                </div>

                <div id="mobile-menu" class="mobile-drawer is-hidden">
                    <a href="/pages/catalog.html" class="mobile-drawer__link">
                        <i class="fa-solid fa-store"></i> Catalog
                    </a>
                    <a href="/pages/vendors.html" class="mobile-drawer__link">
                        <i class="fa-solid fa-tags"></i> Vendors
                    </a>
                    <div id="mobile-role-links" class="mobile-drawer__group">
                        ${this.getMobileDynamicLinksHtml(user, canCheckOut, canManageSupply)}
                    </div>
                </div>
            </header>
            <div id="partials-container"></div>
        `;
    }

    updateUserNavState() {
        const user = AppState.currentUser;
        const userNavContainer = this.querySelector('#user-nav-container');

        if (userNavContainer) {
            userNavContainer.innerHTML = this.getUserNavContent(user);
        }

        const userRole = (user?.role || ROLES.MEMBER).toLowerCase().trim().replace(/\s+/g, '_');
        const canManageSupply = hasPermission(userRole, PERMISSIONS.MANAGE_SUPPLY);
        const canCheckOut = hasPermission(userRole, PERMISSIONS.CHECK_OUT_ITEMS);

        const dynamicNav = this.querySelector('#nav-dynamic-links');
        if (dynamicNav) {
            dynamicNav.innerHTML = this.getDesktopDynamicLinksHtml(user, canCheckOut, canManageSupply);
        }

        const reqWrapper = this.querySelector('#requisition-btn-wrapper');
        if (reqWrapper) {
            reqWrapper.innerHTML = canCheckOut ? `
                <button id="btn-requisition-toggle" class="header-icon-btn" title="Booster Requisition List">
                    <i class="fa-solid fa-truck-ramp-box header-icon-btn__icon--amber"></i>
                    <span id="requisition-badge" class="header-badge header-badge--amber">${this.getRequisitionCount()}</span>
                </button>
            ` : '';
        }

        const mobileRoleLinks = this.querySelector('#mobile-role-links');
        if (mobileRoleLinks) {
            mobileRoleLinks.innerHTML = this.getMobileDynamicLinksHtml(user, canCheckOut, canManageSupply);
        }

        this.setupAuthAndNavListeners();
    }

    getUserNavContent(user) {
        return user ? `
            <div class="header-user">
                <a href="/pages/profile.html" class="header-user__info" title="View Profile & Issued Gear">
                    <span class="header-user__name">${user.fullName || 'Member'}</span>
                    <span class="header-user__role">${(user.role || ROLES.MEMBER).replace(/_/g, ' ')}</span>
                </a>
                <button id="btn-user-logout" title="Sign Out" class="header-logout-btn">
                    <i class="fa-solid fa-right-from-bracket"></i>
                </button>
            </div>
        ` : `
            <button id="btn-open-auth-modal" class="btn btn--primary">
                <i class="fa-solid fa-right-to-bracket"></i> Sign In
            </button>
        `;
    }

    setupAuthAndNavListeners() {
        const mobileCheck = this.querySelector('#mobile-menu-check');
        if (mobileCheck) {
            mobileCheck.onchange = () => {
                this.querySelector('#mobile-menu')?.classList.toggle('is-hidden', !mobileCheck.checked);
            };
        }

        const authModal = this.querySelector('#auth-modal');
        const btnOpenAuth = this.querySelector('#btn-open-auth-modal');
        if (btnOpenAuth) {
            btnOpenAuth.onclick = () => authModal?.classList.remove('hidden', 'is-hidden');
        }

        const btnCloseAuth = this.querySelector('#btn-close-auth-modal');
        if (btnCloseAuth) {
            btnCloseAuth.onclick = () => authModal?.classList.add('is-hidden');
        }

        if (authModal) {
            authModal.onclick = (e) => {
                if (e.target === authModal) authModal.classList.add('is-hidden');
            };
        }

        const btnLogout = this.querySelector('#btn-user-logout');
        if (btnLogout) {
            btnLogout.onclick = () => {
                if (window.handleUserLogout) window.handleUserLogout();
            };
        }

        const titleEl = this.querySelector('#auth-modal-title');
        const loginForm = this.querySelector('#login-form');
        const regForm = this.querySelector('#register-form');
        const resetForm = this.querySelector('#reset-password-form');
        const updateEmailForm = this.querySelector('#update-email-form');

        const showForm = (activeForm, title) => {
            [loginForm, regForm, resetForm, updateEmailForm].forEach(f => f?.classList.add('is-hidden'));
            activeForm?.classList.remove('hidden', 'is-hidden');
            if (titleEl) titleEl.textContent = title;
        };

        const bindClick = (selector, handler) => {
            const el = this.querySelector(selector);
            if (el) el.onclick = handler;
        };

        bindClick('#btn-goto-register', () => showForm(regForm, 'Create an Account'));
        bindClick('#btn-goto-login-from-reg', () => showForm(loginForm, 'Sign In to EquipShare'));
        bindClick('#btn-goto-reset', () => showForm(resetForm, 'Reset Password'));
        bindClick('#btn-goto-login-from-reset', () => showForm(loginForm, 'Sign In to EquipShare'));
        bindClick('#btn-goto-update-email', () => showForm(updateEmailForm, 'Correction: Update Email'));
        bindClick('#btn-goto-login-from-update', () => showForm(loginForm, 'Sign In to EquipShare'));

        if (loginForm) {
            loginForm.onsubmit = (e) => {
                e.preventDefault();
                if (window.handleUserLogin) window.handleUserLogin(e);
            };
        }

        if (regForm) {
            regForm.onsubmit = (e) => {
                e.preventDefault();
                if (window.handleUserRegister) window.handleUserRegister(e);
            };
        }

        if (resetForm) {
            resetForm.onsubmit = (e) => {
                e.preventDefault();
                if (window.handlePasswordReset) window.handlePasswordReset(e);
            };
        }

        if (updateEmailForm) {
            updateEmailForm.onsubmit = (e) => {
                e.preventDefault();
                if (window.handleUpdateEmail) window.handleUpdateEmail(e);
            };
        }
    }

    startGuestSignupPromptTimer(delayMs = 25000) {
        const PROMPT_KEY = 'equipshare_guest_prompt_shown';

        // Never nag if already signed in, already prompted this session, or on the training page
        if (AppState.currentUser) return;
        if (sessionStorage.getItem(PROMPT_KEY) === 'true') return;
        if (window.location.pathname.includes('training.html')) return;

        clearTimeout(this._guestPromptTimer);
        this._guestPromptTimer = setTimeout(() => {
            // Re-check auth state after the delay (Firebase auth may have resolved)
            if (AppState.currentUser) return;
            if (sessionStorage.getItem(PROMPT_KEY) === 'true') return;

            const authModal = this.querySelector('#auth-modal');
            if (!authModal || !authModal.classList.contains('is-hidden')) return;

            // Mark as shown for this session
            sessionStorage.setItem(PROMPT_KEY, 'true');

            // Switch directly to the Create Account form inside the auth modal
            const titleEl = this.querySelector('#auth-modal-title');
            const loginForm = this.querySelector('#login-form');
            const regForm = this.querySelector('#register-form');
            const resetForm = this.querySelector('#reset-password-form');
            const updateEmailForm = this.querySelector('#update-email-form');

            [loginForm, resetForm, updateEmailForm].forEach(f => f?.classList.add('is-hidden'));
            regForm?.classList.remove('hidden', 'is-hidden');
            if (titleEl) titleEl.textContent = 'Create an Account';

            authModal.classList.remove('hidden', 'is-hidden');
        }, delayMs);
    }
}

customElements.define('app-header', AppHeader);

export { AppHeader };