// /js/auth.js - Authentication & User Session Management (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import {
    listenToAuthState,
    getUserProfile,
    loginUserAccount,
    registerUserAccount,
    logoutUserAccount,
    resetUserPassword,
    correctUserEmail
} from '/js/firebase-db.js';

const USER_CACHE_KEY = 'equipshare_cached_user';

// Hydrate AppState.currentUser synchronously on script load to prevent header layout shift
try {
    const cachedUser = localStorage.getItem(USER_CACHE_KEY);
    if (cachedUser) {
        AppState.currentUser = JSON.parse(cachedUser);
    }
} catch {
    AppState.currentUser = null;
}

let authInitialized = false;
let authResolved = false;
const authCallbacks = [];

export function initAuth(onUserChanged) {
    bindAuthModalEvents();

    if (typeof onUserChanged === 'function') {
        authCallbacks.push(onUserChanged);
        if (authResolved || AppState.currentUser) {
            onUserChanged(AppState.currentUser);
        }
    }

    if (authInitialized) return;
    authInitialized = true;

    listenToAuthState(async (user) => {
        let nextUser = null;

        if (user) {
            try {
                nextUser = await getUserProfile(user.uid) || {
                    uid: user.uid,
                    fullName: user.displayName || user.email.split('@')[0],
                    email: user.email,
                    role: 'member'
                };
            } catch (err) {
                console.warn("Could not fetch Firestore user profile:", err);
                nextUser = {
                    uid: user.uid,
                    fullName: user.email.split('@')[0],
                    email: user.email,
                    role: 'member'
                };
            }

            try {
                localStorage.setItem(USER_CACHE_KEY, JSON.stringify(nextUser));
            } catch { /* ignore storage quota errors */ }
        } else {
            localStorage.removeItem(USER_CACHE_KEY);
        }

        const prevJson = JSON.stringify(AppState.currentUser);
        const nextJson = JSON.stringify(nextUser);
        const stateChanged = prevJson !== nextJson;

        AppState.currentUser = nextUser;
        authResolved = true;

        if (stateChanged) {
            renderUserNavPill();
            window.dispatchEvent(new CustomEvent('user-state-changed', { detail: AppState.currentUser }));
        }

        authCallbacks.forEach(cb => {
            try {
                cb(AppState.currentUser);
            } catch (err) {
                console.error("Error in auth state callback:", err);
            }
        });
    });
}

export function renderUserNavPill() {
    const container = document.getElementById('user-nav-container');
    if (!container) return;

    if (AppState.currentUser) {
        const roleName = (AppState.currentUser.role || 'member').replace(/_/g, ' ');
        container.innerHTML = `
            <div class="header-user">
                <a href="/pages/profile.html" class="header-user__info" title="View Profile & Issued Gear">
                    <span class="header-user__name">${AppState.currentUser.fullName || 'Member'}</span>
                    <span class="header-user__role">${roleName}</span>
                </a>
                <button type="button" onclick="handleUserLogout()" title="Sign Out" class="header-logout-btn">
                    <i class="fa-solid fa-right-from-bracket"></i>
                </button>
            </div>
        `;
    } else {
        container.innerHTML = `
            <button type="button" onclick="openAuthModal()" class="btn btn--primary">
                <i class="fa-solid fa-right-to-bracket"></i> Sign In
            </button>
        `;
    }
}

export function openAuthModal(mode = 'login') {
    bindAuthModalEvents();
    window.toggleAuthMode(mode);
    const modal = document.getElementById('auth-modal');
    if (modal) {
        modal.classList.remove('hidden', 'is-hidden');
        modal.style.display = ''; // Clear any leftover inline display:none
    }
}

export function closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (modal) {
        modal.classList.add('is-hidden');
    }
}

window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;

window.toggleAuthMode = function (mode = 'login') {
    const forms = {
        login: document.getElementById('login-form'),
        register: document.getElementById('register-form'),
        reset: document.getElementById('reset-password-form'),
        update: document.getElementById('update-email-form')
    };

    const titles = {
        login: 'Sign In to EquipShare',
        register: 'Create New Account',
        reset: 'Reset Password',
        update: 'Update Account Email'
    };

    const titleEl = document.getElementById('auth-modal-title');
    const feedbackEl = document.getElementById('auth-modal-feedback');

    if (feedbackEl) feedbackEl.classList.add('is-hidden');

    Object.entries(forms).forEach(([key, formEl]) => {
        if (!formEl) return;
        if (key === mode) {
            formEl.classList.remove('hidden', 'is-hidden');
        } else {
            formEl.classList.add('is-hidden');
        }
    });

    if (titleEl) {
        titleEl.textContent = titles[mode] || titles.login;
    }
};

function bindAuthModalEvents() {
    const modal = document.getElementById('auth-modal');
    if (!modal || modal.dataset.bound === 'true') return;
    modal.dataset.bound = 'true';

    // Close button & backdrop click
    document.getElementById('btn-close-auth-modal')?.addEventListener('click', closeAuthModal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAuthModal();
    });

    // Mode switcher buttons
    document.getElementById('btn-goto-register')?.addEventListener('click', () => window.toggleAuthMode('register'));
    document.getElementById('btn-goto-login-from-reg')?.addEventListener('click', () => window.toggleAuthMode('login'));
    document.getElementById('btn-goto-reset')?.addEventListener('click', () => window.toggleAuthMode('reset'));
    document.getElementById('btn-goto-login-from-reset')?.addEventListener('click', () => window.toggleAuthMode('login'));
    document.getElementById('btn-goto-update-email')?.addEventListener('click', () => window.toggleAuthMode('update'));
    document.getElementById('btn-goto-login-from-update')?.addEventListener('click', () => window.toggleAuthMode('login'));

    // Form submit handlers
    document.getElementById('login-form')?.addEventListener('submit', window.handleUserLogin);
    document.getElementById('register-form')?.addEventListener('submit', window.handleUserRegister);
    document.getElementById('reset-password-form')?.addEventListener('submit', window.handlePasswordReset);
    document.getElementById('update-email-form')?.addEventListener('submit', window.handleUpdateEmail);
}

// Auto-bind once DOM is parsed (even if injected via header component)
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindAuthModalEvents);
} else {
    bindAuthModalEvents();
}

window.handleUserLogin = async function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    const emailEl = document.getElementById('login-email');
    const passwordEl = document.getElementById('login-password');

    const email = emailEl?.value?.trim();
    const password = passwordEl?.value;

    if (!email || !password) {
        window.showAlert("Login Failed", "Please enter both email and password.", "error");
        return;
    }

    try {
        const cred = await loginUserAccount(email, password);
        if (passwordEl) passwordEl.value = '';

        // Immediately hydrate & notify header so menu updates without delay
        if (cred?.user) {
            const profile = await getUserProfile(cred.user.uid, true).catch(() => null);
            AppState.currentUser = profile || {
                uid: cred.user.uid,
                fullName: cred.user.displayName || cred.user.email.split('@')[0],
                email: cred.user.email,
                role: 'member'
            };
            try {
                localStorage.setItem(USER_CACHE_KEY, JSON.stringify(AppState.currentUser));
            } catch { /* ignore */ }

            renderUserNavPill();
            window.dispatchEvent(new CustomEvent('user-state-changed', { detail: AppState.currentUser }));
        }

        if (typeof showToast === 'function') showToast("Signed in successfully!");
        closeAuthModal();
    } catch (err) {}
};

window.handleUserRegister = async function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    const name = document.getElementById('reg-name')?.value?.trim();
    const phone = document.getElementById('reg-phone')?.value?.trim();
    const email = document.getElementById('reg-email')?.value?.trim();
    const password = document.getElementById('reg-password')?.value;

    if (!email || !password || !name) {
        window.showAlert("Registration Failed", "Please complete all required registration fields.", "error");
        return;
    }

    try {
        await registerUserAccount(email, password, name, phone);

        const passwordEl = document.getElementById('reg-password');
        if (passwordEl) passwordEl.value = '';

        if (typeof showToast === 'function') showToast("Account created and linked successfully!");
        closeAuthModal();
    } catch (err) {
        console.error("Registration Error:", err);
        window.showAlert("Registration Failed", err.message, "error");
    }
};

window.handleUserLogout = async function () {
    try {
        await logoutUserAccount();
        localStorage.removeItem(USER_CACHE_KEY);
        AppState.currentUser = null;
        renderUserNavPill();
        window.dispatchEvent(new CustomEvent('user-state-changed'));
        if (typeof showToast === 'function') showToast("Signed out.");
    } catch (err) {
        console.error("Logout failed:", err);
        window.showAlert("Logout Failed", err.message, "error");
    }
};

window.handlePasswordReset = async function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const email = document.getElementById('reset-email')?.value?.trim();

    if (!email) {
        window.showAlert("Reset Failed", "Please enter your registered email address.", "error");
        return;
    }

    try {
        await resetUserPassword(email);
        window.showAlert("Reset Email Sent", `Password reset link sent to ${email}. Please check your inbox and spam folder.`, "success");
        window.toggleAuthMode('login');
    } catch (error) {
        window.showAlert("Password Reset Failed", error.message, "error");
    }
};

window.handleUpdateEmail = async function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const identifier = document.getElementById('update-user-identifier')?.value?.trim();
    const password = document.getElementById('update-email-password')?.value;
    const newEmail = document.getElementById('update-new-email')?.value?.trim();

    try {
        const updatedEmail = await correctUserEmail(identifier, password, newEmail);
        window.showAlert("Email Updated", `Your account email has been corrected to ${updatedEmail}. You can now sign in.`, "success");

        const loginEmailInput = document.getElementById('login-email');
        if (loginEmailInput) loginEmailInput.value = updatedEmail;

        window.toggleAuthMode('login');
    } catch (error) {
        window.showAlert("Email Correction Failed", error.message, "error");
    }
};