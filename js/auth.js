// /js/auth.js - Authentication & User Session Management (Pure CSS)
import { AppState, saveCurrentUser, showToast } from '/js/state.js';
import {
    listenToAuthState,
    getUserProfile,
    loginUserAccount,
    loginWithGoogleAccount,
    registerUserAccount,
    logoutUserAccount,
    resetUserPassword,
    correctUserEmail
} from '/js/firebase-db.js';

let authInitialized = false;
let authResolved = false;
const authCallbacks = [];

function validateStrongPassword(password) {
    if (!password || password.length < 8) {
        return "Password must be at least 8 characters long.";
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(password)) {
        return "Password must include at least one special character (e.g. ! @ # $ % & *).";
    }
    return null;
}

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
                const profile = await getUserProfile(user.uid);
                nextUser = {
                    uid: user.uid,
                    email: user.email,
                    fullName: profile?.fullName || user.displayName || user.email.split('@')[0],
                    phone: profile?.phone || '',
                    role: profile?.role || 'member',
                    ...(profile || {})
                };
            } catch (err) {
                console.warn("Could not fetch Firestore user profile:", err);
                nextUser = {
                    uid: user.uid,
                    fullName: user.displayName || user.email.split('@')[0],
                    email: user.email,
                    role: 'member'
                };
            }
        }

        saveCurrentUser(nextUser);
        authResolved = true;

        authCallbacks.forEach(cb => {
            try {
                cb(AppState.currentUser);
            } catch (err) {
                console.error("Error in auth state callback:", err);
            }
        });
    });
}

export function openAuthModal(mode = 'login') {
    bindAuthModalEvents();
    window.toggleAuthMode(mode);
    const modal = document.getElementById('auth-modal');
    if (modal) {
        modal.classList.remove('hidden', 'is-hidden');
        modal.style.display = '';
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

    document.getElementById('btn-close-auth-modal')?.addEventListener('click', closeAuthModal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAuthModal();
    });

    document.getElementById('btn-goto-register')?.addEventListener('click', () => window.toggleAuthMode('register'));
    document.getElementById('btn-goto-login-from-reg')?.addEventListener('click', () => window.toggleAuthMode('login'));
    document.getElementById('btn-goto-reset')?.addEventListener('click', () => window.toggleAuthMode('reset'));
    document.getElementById('btn-goto-login-from-reset')?.addEventListener('click', () => window.toggleAuthMode('login'));
    document.getElementById('btn-goto-update-email')?.addEventListener('click', () => window.toggleAuthMode('update'));
    document.getElementById('btn-goto-login-from-update')?.addEventListener('click', () => window.toggleAuthMode('login'));

    document.getElementById('login-form')?.addEventListener('submit', window.handleUserLogin);
    document.getElementById('register-form')?.addEventListener('submit', window.handleUserRegister);
    document.getElementById('reset-password-form')?.addEventListener('submit', window.handlePasswordReset);
    document.getElementById('update-email-form')?.addEventListener('submit', window.handleUpdateEmail);

    document.getElementById('btn-google-auth-login')?.addEventListener('click', window.handleGoogleAuth);
    document.getElementById('btn-google-auth-reg')?.addEventListener('click', window.handleGoogleAuth);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindAuthModalEvents);
} else {
    bindAuthModalEvents();
}

let googleAuthInProgress = false;

window.handleGoogleAuth = async function () {
    if (googleAuthInProgress) return;
    googleAuthInProgress = true;

    try {
        const { user, profile } = await loginWithGoogleAccount();
        const hydratedUser = {
            uid: user.uid,
            email: user.email,
            fullName: profile?.fullName || user.displayName || user.email.split('@')[0],
            phone: profile?.phone || '',
            role: profile?.role || 'member',
            ...(profile || {})
        };
        saveCurrentUser(hydratedUser);
        if (typeof showToast === 'function') showToast(`Signed in as ${hydratedUser.fullName}!`);
        closeAuthModal();
    } catch (err) {
        if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
        console.error("Google Auth Error:", err);
        if (window.showAlert) window.showAlert("Google Sign-In Failed", err.message, "error");
    } finally {
        googleAuthInProgress = false;
    }
};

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

        if (cred?.user) {
            const profile = await getUserProfile(cred.user.uid, true).catch(() => null);
            const hydratedUser = {
                uid: cred.user.uid,
                email: cred.user.email,
                fullName: profile?.fullName || cred.user.displayName || cred.user.email.split('@')[0],
                phone: profile?.phone || '',
                role: profile?.role || 'member',
                ...(profile || {})
            };
            saveCurrentUser(hydratedUser);
        }

        if (typeof showToast === 'function') showToast("Signed in successfully!");
        closeAuthModal();
    } catch (err) {
        console.error("Authentication Error:", err);
        if (err.code === 'auth/invalid-credential' || err.message?.includes('invalid-credential')) {
            window.showAlert("Invalid Login Credentials", "Please check your email and password, or create an account if you haven't registered yet.", "error");
        } else {
            window.showAlert("Login Failed", err.message, "error");
        }
    }
};

window.handleUserRegister = async function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();

    const firstName = document.getElementById('reg-first-name')?.value?.trim();
    const lastName = document.getElementById('reg-last-name')?.value?.trim();
    const phone = document.getElementById('reg-phone')?.value?.trim();
    const email = document.getElementById('reg-email')?.value?.trim();
    const password = document.getElementById('reg-password')?.value;

    if (!firstName || !lastName || !email || !password) {
        window.showAlert("Registration Failed", "Please enter your first name, last name, email, and password.", "error");
        return;
    }

    const passwordError = validateStrongPassword(password);
    if (passwordError) {
        window.showAlert("Weak Password", passwordError, "warning");
        return;
    }

    try {
        const { user, profile } = await registerUserAccount(email, password, firstName, lastName, phone);

        const passwordEl = document.getElementById('reg-password');
        if (passwordEl) passwordEl.value = '';

        saveCurrentUser({
            uid: user.uid,
            email: user.email,
            fullName: profile.fullName,
            firstName: profile.firstName,
            lastName: profile.lastName,
            phone: profile.phone,
            role: profile.role
        });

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
        saveCurrentUser(null);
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