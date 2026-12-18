// /js/components/appHeader.js - Smooth Role-Aware Navigation Header Shell (Pure CSS)
import { AppState } from '/js/state.js';
import { ROLES, PERMISSIONS, hasPermission } from '/js/roles.js';
import { initAuth } from '/js/auth.js';

const PARTIALS_STORAGE_KEY = 'Equipshare_partials_v7';

const PartialCache = (() => {
    try {
        const cached = sessionStorage.getItem(PARTIALS_STORAGE_KEY);
        if (cached) {
            const parsed = JSON.parse(cached);
            return {
                cart: parsed.cart || null,
                requisition: parsed.requisition || null,
                auth: parsed.auth || null,
                itemModals: parsed.itemModals || null,
                fetchPromise: null
            };
        }
    } catch { /* ignore storage errors */ }
    return { cart: null, requisition: null, auth: null, itemModals: null, fetchPromise: null };
})();

class appHeader extends HTMLElement {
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
            document.addEventListener('click', (e) => {
                if (!this.contains(e.target)) {
                    this.querySelector('#user-account-menu')?.classList.add('is-hidden');
                }
            });
            this._hasStateListener = true;
        }

        initAuth(() => this.updateUserNavState());
        this.updateUserNavState();
        this.loadPartials();
    }

    getCartCount() {
        return (AppState.cart || []).reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
    }

    getRequisitionCount() {
        return (AppState.requisition || []).reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
    }

    getDisplayLastName(user) {
        if (!user) return 'Member';
        if (user.lastName && user.lastName.trim()) return user.lastName.trim();
        const parts = (user.fullName || '').trim().split(/\s+/).filter(Boolean);
        return parts.length > 0 ? parts[parts.length - 1] : 'Member';
    }

    syncBadges() {
        const cartBadge = this.querySelector('#cart-badge');
        const reqBadge = this.querySelector('#requisition-badge');
        if (cartBadge) cartBadge.textContent = this.getCartCount();
        if (reqBadge) reqBadge.textContent = this.getRequisitionCount();
    }

    async fetchPartials() {
        if (PartialCache.cart !== null && PartialCache.requisition !== null && PartialCache.auth !== null && PartialCache.itemModals !== null) {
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
            fetchPartial('/partials/auth-modal.html'),
            fetchPartial('/partials/item-modals.html')
        ]).then(([cartHtml, requisitionHtml, authHtml, itemModalsHtml]) => {
            PartialCache.cart = cartHtml;
            PartialCache.requisition = requisitionHtml;
            PartialCache.auth = authHtml;
            PartialCache.itemModals = itemModalsHtml;

            try {
                sessionStorage.setItem(PARTIALS_STORAGE_KEY, JSON.stringify({
                    cart: cartHtml,
                    requisition: requisitionHtml,
                    auth: authHtml,
                    itemModals: itemModalsHtml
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

        container.innerHTML = (partials.cart || '') + (partials.requisition || '') + (partials.auth || '') + (partials.itemModals || '');
        this.setupAuthAndNavListeners();
        this.syncBadges();
        this.startGuestSignupPromptTimer();
    }

    getDesktopDynamicLinksHtml(canCheckOut, canManageSupply) {
        return `
            ${canCheckOut ? `
                <a href="/pages/return.html" class="site-nav__link">
                    <i class="fa-solid fa-rotate-left"></i>Check-In
                </a>
                <a href="/pages/promotions.html" class="site-nav__link">
                    <i class="fa-solid fa-award"></i>Promotions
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
            ${canCheckOut ? `
                <a href="/pages/help.html" class="site-nav__link">
                    <i class="fa-solid fa-circle-question"></i>Help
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
                <a href="/pages/promotions.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-award"></i> Promotions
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
            ${canCheckOut ? `
                <a href="/pages/help.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-circle-question"></i> Help &amp; Training
                </a>
            ` : ''}
            <hr style="border: none; border-top: 1px solid #334155; margin: 0.25rem 0;">
            ${user ? `
                <a href="/pages/profile.html" class="mobile-drawer__link">
                    <i class="fa-solid fa-user"></i>Profile &amp; Issued Gear
                </a>
                <button type="button" id="btn-mobile-user-logout" class="mobile-drawer__link" style="width: 100%; text-align: left; color: #f87171;">
                    <i class="fa-solid fa-right-from-bracket"></i> Sign Out
                </button>
            ` : `
                <button type="button" id="btn-mobile-open-auth" class="mobile-drawer__link" style="width: 100%; text-align: left; color: #84cc16; font-weight: 700;">
                    <i class="fa-solid fa-right-to-bracket"></i> Sign In
                </button>
            `}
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
                                ${this.getDesktopDynamicLinksHtml(canCheckOut, canManageSupply)}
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
            dynamicNav.innerHTML = this.getDesktopDynamicLinksHtml(canCheckOut, canManageSupply);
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
        if (!user) {
            return `
                <button id="btn-open-auth-modal" class="btn btn--primary">
                    <i class="fa-solid fa-right-to-bracket"></i> Sign In
                </button>
            `;
        }

        const roleLabel = (user.role || ROLES.MEMBER).replace(/_/g, ' ');

        return `
            <div class="header-user-dropdown" style="position: relative;">
                <button type="button" id="btn-user-menu-toggle" class="header-user" title="${user.fullName}" style="display: flex; align-items: center; gap: 0.40rem; padding: 0.30rem 0.6rem; border-radius: var(--radius-md); background: var(--chrome-dark-elevated);">
                    <div class="header-user__info" style="display: block; text-align: right;">
                        <span class="header-user__name">${user.fullName}</span>
                        <span class="header-user__role">${roleLabel}</span>
                    </div>
                    <i class="fa-solid fa-chevron-down" style="font-size: 0.625rem; color: #94a3b8;"></i>
                </button>

                <div id="user-account-menu" class="is-hidden" style="position: absolute; right: 0; top: calc(100% + 0.45rem); min-width: 12.5rem; background: var(--bg-canvas); color: var(--text-main); border-radius: var(--radius-md); box-shadow: 0 12px 28px rgba(0,0,0,0.28); padding: 0.4rem; z-index: 60; display: flex; flex-direction: column; gap: 0.2rem;">
                    <div style="padding: 0.35rem 0.65rem; font-size: 0.6875rem; font-weight: 700; color: var(--text-subtle);">
                        ${user.fullName}
                    </div>
                    <a href="/pages/profile.html" class="mobile-drawer__link" style="color: var(--text-main); border-radius: var(--radius-sm);">
                        <i class="fa-solid fa-user"></i> Profile &amp; Issued Gear
                    </a>
                    <hr style="border: none; border-top: 1px solid rgba(0,0,0,0.08); margin: 0.15rem 0;">
                    <button type="button" id="btn-user-logout" class="mobile-drawer__link" style="width: 100%; text-align: left; color: var(--status-danger); border-radius: var(--radius-sm);">
                        <i class="fa-solid fa-right-from-bracket"></i> Sign Out
                    </button>
                </div>
            </div>
        `;
    }

    setupAuthAndNavListeners() {
        const mobileCheck = this.querySelector('#mobile-menu-check');
        const mobileMenu = this.querySelector('#mobile-menu');
        if (mobileCheck) {
            mobileCheck.onchange = () => {
                mobileMenu?.classList.toggle('is-hidden', !mobileCheck.checked);
            };
        }

        const closeMobileDrawer = () => {
            if (mobileCheck) mobileCheck.checked = false;
            mobileMenu?.classList.add('is-hidden');
        };

        const btnCartToggle = this.querySelector('#btn-cart-toggle');
        const cartDrawer = this.querySelector('#cart-drawer');
        if (btnCartToggle && cartDrawer) {
            btnCartToggle.onclick = () => {
                cartDrawer.classList.toggle('hidden');
                cartDrawer.classList.toggle('is-hidden');
            };
        }

        const btnUserMenu = this.querySelector('#btn-user-menu-toggle');
        const userAccountMenu = this.querySelector('#user-account-menu');
        if (btnUserMenu && userAccountMenu) {
            btnUserMenu.onclick = (e) => {
                e.stopPropagation();
                userAccountMenu.classList.toggle('is-hidden');
            };
        }

        const authModal = this.querySelector('#auth-modal');
        const btnOpenAuth = this.querySelector('#btn-open-auth-modal');
        if (btnOpenAuth) {
            btnOpenAuth.onclick = () => authModal?.classList.remove('hidden', 'is-hidden');
        }

        const btnMobileOpenAuth = this.querySelector('#btn-mobile-open-auth');
        if (btnMobileOpenAuth) {
            btnMobileOpenAuth.onclick = () => {
                closeMobileDrawer();
                authModal?.classList.remove('hidden', 'is-hidden');
            };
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
                userAccountMenu?.classList.add('is-hidden');
                if (window.handleUserLogout) window.handleUserLogout();
            };
        }

        const btnMobileLogout = this.querySelector('#btn-mobile-user-logout');
        if (btnMobileLogout) {
            btnMobileLogout.onclick = () => {
                closeMobileDrawer();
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
        bindClick('#btn-google-auth-login', () => window.handleGoogleAuth && window.handleGoogleAuth());
        bindClick('#btn-google-auth-reg', () => window.handleGoogleAuth && window.handleGoogleAuth());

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

        if (AppState.currentUser) return;
        if (sessionStorage.getItem(PROMPT_KEY) === 'true') return;
        if (window.location.pathname.includes('training.html') || window.location.pathname.includes('help.html')) return;

        clearTimeout(this._guestPromptTimer);
        this._guestPromptTimer = setTimeout(() => {
            if (AppState.currentUser) return;
            if (sessionStorage.getItem(PROMPT_KEY) === 'true') return;

            const authModal = this.querySelector('#auth-modal');
            if (!authModal || !authModal.classList.contains('is-hidden')) return;

            sessionStorage.setItem(PROMPT_KEY, 'true');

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

customElements.define('app-header', appHeader);

export { appHeader };