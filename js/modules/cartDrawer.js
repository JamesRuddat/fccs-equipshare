// /js/modules/cartDrawer.js - Universal Shopping Cart Drawer Module (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { auth } from '/js/firebase-db.js';

function resolveItemVariantId(item) {
    if (!item) return '';

    const selectedSize = (item.selectedSize || 'OS').trim().toUpperCase();
    const variantMap = item.variantMap || {};

    // 1. Try matching the selected size against Shopify variant titles
    for (const [vTitle, vId] of Object.entries(variantMap)) {
        const cleanTitle = String(vTitle || '').trim().toUpperCase();
        if (cleanTitle === selectedSize || (selectedSize !== 'OS' && cleanTitle.includes(selectedSize))) {
            return String(vId).trim();
        }
    }

    // 2. Fallback to the item's default variantId
    if (item.variantId && String(item.variantId).trim()) {
        return String(item.variantId).trim();
    }

    // 3. Fallback to ?variant= inside vanguardUrl
    if (item.vanguardUrl) {
        try {
            return new URL(item.vanguardUrl.trim()).searchParams.get('variant') || '';
        } catch { /* ignore invalid URLs */ }
    }

    return '';
}

export function buildVanguardCartUrlFromCart(cart) {
    const qtyByVariant = new Map();

    for (const item of cart || []) {
        const variantId = resolveItemVariantId(item);
        if (!variantId) continue;

        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
        qtyByVariant.set(variantId, (qtyByVariant.get(variantId) || 0) + qty);
    }

    if (qtyByVariant.size === 0) return '';

    const parts = Array.from(qtyByVariant.entries()).map(([vId, qty]) => `${vId}:${qty}`);
    return `https://www.vanguardmil.com/cart/${parts.join(',')}`;
}

export function renderCartDrawer() {
    const container = document.getElementById('cart-items-container');
    const badgeEl = document.getElementById('cart-badge');
    const drawerCountEl = document.getElementById('cart-drawer-count');
    const totalValEl = document.getElementById('cart-total-value');
    const buyVanguardBtn = document.getElementById('btn-cart-buy-vanguard');

    const cart = AppState.cart || [];
    const totalItemCount = cart.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);
    const totalValue = cart.reduce((sum, item) => {
        const price = parseFloat(item.price) || 0;
        const qty = parseInt(item.quantity, 10) || 1;
        return sum + price * qty;
    }, 0);

    if (badgeEl) badgeEl.textContent = totalItemCount;
    if (drawerCountEl) drawerCountEl.textContent = totalItemCount;
    if (totalValEl) totalValEl.textContent = `$${totalValue.toFixed(2)}`;

    if (buyVanguardBtn) {
        const hasVanguardItems = Boolean(buildVanguardCartUrlFromCart(cart));
        buyVanguardBtn.classList.toggle('is-hidden', !hasVanguardItems);
    }

    if (!container) return;

    if (cart.length === 0) {
        container.innerHTML = `<p class="drawer-empty">Your cart is currently empty.</p>`;
        return;
    }

    container.innerHTML = cart.map((item, index) => {
        const rawPrice = parseFloat(item.price) || 0;
        const sizeTag = item.selectedSize && item.selectedSize !== 'OS' ? `Size: ${item.selectedSize}` : '';
        const qty = item.quantity || 1;

        return `
            <div class="drawer-item">
                <div class="drawer-item__info">
                    <div class="drawer-item__top">
                        <span class="drawer-item__code font-mono">${item.locationCode || 'N/A'}</span>
                        ${sizeTag ? `<span class="drawer-item__meta">${sizeTag}</span>` : ''}
                    </div>
                    <div class="drawer-item__title">${item.title}</div>
                    <div class="drawer-item__price">
                        <span class="drawer-item__retail">$${(rawPrice * qty).toFixed(2)}</span>
                        <span class="drawer-item__loan">$0.00</span>
                    </div>
                </div>

                <!-- Full-Width Bottom Controls -->
                <div class="drawer-item__actions">
                    <div class="qty-stepper">
                        <button type="button" data-action="adjust-cart-qty" data-cart-index="${index}" data-delta="-1" class="qty-stepper__btn">-</button>
                        <span class="qty-stepper__val">${qty}</span>
                        <button type="button" data-action="adjust-cart-qty" data-cart-index="${index}" data-delta="1" class="qty-stepper__btn">+</button>
                    </div>

                    <button type="button" data-action="remove-cart-item" data-cart-index="${index}" class="drawer-item__remove" title="Remove item">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

export function setupCartDrawer() {
    window.addEventListener('cart-updated', () => {
        renderCartDrawer();
    });

    document.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('#btn-cart-toggle');
        const closeBtn = e.target.closest('#btn-close-cart-drawer');
        const clearBtn = e.target.closest('#btn-clear-cart');
        const proceedBtn = e.target.closest('#btn-proceed-picklist');
        const buyVanguardBtn = e.target.closest('#btn-cart-buy-vanguard');

        const removeBtn = e.target.closest('[data-action="remove-cart-item"]');
        const qtyBtn = e.target.closest('[data-action="adjust-cart-qty"]');

        const drawer = document.getElementById('cart-drawer');

        if (toggleBtn) {
            e.preventDefault();
            renderCartDrawer();
            drawer?.classList.remove('hidden', 'is-hidden');
            return;
        } else if (closeBtn) {
            e.preventDefault();
            drawer?.classList.add('is-hidden');
            return;
        } else if (e.target === drawer) {
            drawer.classList.add('is-hidden');
            return;
        }

        if (removeBtn) {
            e.preventDefault();
            const index = parseInt(removeBtn.dataset.cartIndex, 10);
            if (AppState.cart && index >= 0) {
                const removed = AppState.cart.splice(index, 1)[0];
                saveCart();
                if (removed) showToast(`Removed ${removed.title} from cart.`);
            }
        } else if (qtyBtn) {
            e.preventDefault();
            const index = parseInt(qtyBtn.dataset.cartIndex, 10);
            const delta = parseInt(qtyBtn.dataset.delta, 10);
            if (AppState.cart && index >= 0) {
                const newQty = (AppState.cart[index].quantity || 1) + delta;
                if (newQty <= 0) {
                    AppState.cart.splice(index, 1);
                } else {
                    AppState.cart[index].quantity = newQty;
                }
                saveCart();
            }
        } else if (clearBtn) {
            e.preventDefault();
            AppState.cart = [];
            saveCart();
            showToast("Cart cleared.");
        } else if (buyVanguardBtn) {
            e.preventDefault();
            const url = buildVanguardCartUrlFromCart(AppState.cart || []);
            if (!url) {
                showToast("No items with a Vanguard variant ID in cart.");
                return;
            }
            window.open(url, '_blank', 'noopener');
        } else if (proceedBtn) {
            e.preventDefault();

            if (!auth.currentUser) {
                drawer?.classList.add('is-hidden');

                const authModal = document.getElementById('auth-modal');
                if (authModal) {
                    authModal.classList.remove('hidden', 'is-hidden');
                } else if (typeof window.showAlert === 'function') {
                    window.showAlert('Sign In Required', 'Please sign in to view your pick list and place supply requests.', 'warning');
                } else {
                    showToast('Please sign in to proceed.', 'warning');
                }
                return;
            }

            drawer?.classList.add('is-hidden');
            window.location.href = '/pages/order.html';
        }
    });

    renderCartDrawer();
}