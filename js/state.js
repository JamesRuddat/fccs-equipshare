// /js/state.js - Shared Client State & Toast Notifications (Pure CSS)

const USER_CACHE_KEY = 'equipshare_cached_user';

function loadCachedUser() {
    try {
        const raw = localStorage.getItem(USER_CACHE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export const AppState = {
    supply: [],
    membersList: [],
    cart: JSON.parse(localStorage.getItem('equipshare_cart') || '[]'),
    requisition: JSON.parse(localStorage.getItem('equipshare_requisition') || '[]'),
    currentUser: loadCachedUser()
};

export function saveCurrentUser(user) {
    AppState.currentUser = user || null;
    try {
        if (user) {
            localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
        } else {
            localStorage.removeItem(USER_CACHE_KEY);
        }
    } catch (e) {
        console.error("Failed to write user to localStorage:", e);
    }
    window.dispatchEvent(new CustomEvent('user-state-changed', { detail: AppState.currentUser }));
}

export function saveRequisition() {
    try {
        localStorage.setItem('equipshare_requisition', JSON.stringify(AppState.requisition || []));
    } catch (e) {
        console.error("Failed to write requisition to localStorage:", e);
    }
    window.dispatchEvent(new CustomEvent('requisition-updated'));
}

export function saveCart() {
    localStorage.setItem('equipshare_cart', JSON.stringify(AppState.cart || []));
    window.dispatchEvent(new CustomEvent('cart-updated'));
}

export function showToast(message) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-stack no-print';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = 'toast-item';
    toast.innerHTML = `<i class="fa-solid fa-circle-check toast-item__icon"></i><span>${message}</span>`;

    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}