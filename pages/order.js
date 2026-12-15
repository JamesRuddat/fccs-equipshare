// /js/order.js - Pick List & Atomic Checkout Responsibility Processing (Pure CSS)
import { AppState, saveCart, showToast } from '/js/state.js';
import { initAuth, openAuthModal } from '/js/auth.js';
import { requestSupplyItemsBatch } from '/js/firebase-db.js';

let sigCanvas, sigCtx, isSigning = false, hasSignature = false;

document.addEventListener('DOMContentLoaded', () => {
    initAuth((user) => {
        if (user) {
            AppState.currentUser = user;
            const nameEl = document.getElementById('officer-member-name');
            const emailEl = document.getElementById('officer-member-email');
            const phoneEl = document.getElementById('officer-member-phone');

            if (nameEl && !nameEl.value) nameEl.value = user.fullName || user.displayName || '';
            if (emailEl && !emailEl.value) emailEl.value = user.email || '';
            if (phoneEl && !phoneEl.value) phoneEl.value = user.phone || '';
        }
    });

    renderPickList();
    initSignatureCanvas();
    setupEventListeners();

    window.addEventListener('cart-updated', renderPickList);
});

function setupEventListeners() {
    document.getElementById('btn-print-picklist')?.addEventListener('click', () => window.print());
    document.getElementById('btn-clear-picklist')?.addEventListener('click', clearCurrentCart);
    document.getElementById('btn-clear-sig')?.addEventListener('click', clearSignature);
    document.getElementById('btn-checkout')?.addEventListener('click', finalizeCheckout);

    document.getElementById('picklist-items-container')?.addEventListener('click', (e) => {
        const removeBtn = e.target.closest('[data-action="remove-item"]');
        if (removeBtn) {
            const index = parseInt(removeBtn.dataset.cartIndex, 10);
            removePickListItemByIndex(index);
        }
    });
}

function renderPickList() {
    const container = document.getElementById('picklist-items-container');
    const countEl = document.getElementById('picklist-item-count');
    const totalEl = document.getElementById('picklist-total-val');

    const cart = AppState.cart || [];
    const totalQty = cart.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);

    if (countEl) countEl.textContent = totalQty;
    if (!container) return;

    if (cart.length === 0) {
        container.innerHTML = `<p class="drawer-empty">No items in Pick List. Return to Catalog to browse supply.</p>`;
        if (totalEl) totalEl.textContent = '$0.00';
        return;
    }

    let totalVal = 0;
    container.innerHTML = cart.map((item, index) => {
        const rawPrice = parseFloat(item.price) || 0;
        const qty = parseInt(item.quantity, 10) || 1;
        const itemTotalLiability = rawPrice * qty;
        totalVal += itemTotalLiability;

        const sizeTag = item.selectedSize && item.selectedSize !== 'OS'
            ? `${item.selectedSize}`
            : 'Single Size';

        return `
            <div class="drawer-item">
                <div class="drawer-item__info">
                    <div class="drawer-item__code font-mono">${item.locationCode || 'N/A'}</div>
                    <div class="drawer-item__title">
                        ${item.title || 'Untitled Item'} <strong style="color:var(--brand-primary);">(x${qty})</strong>
                    </div>
                    <div class="drawer-item__meta">${sizeTag}</div>
                    <div class="drawer-item__price" style="display:flex; align-items:center; gap:0.5rem;">
                        <span><strong>$${itemTotalLiability.toFixed(2)}</strong> value</span>
                        <span class="badge badge--in">Free Loan</span>
                    </div>
                </div>
                <button type="button" data-action="remove-item" data-cart-index="${index}" class="drawer-item__remove no-print" title="Remove Item">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `;
    }).join('');

    if (totalEl) totalEl.textContent = `$${totalVal.toFixed(2)}`;
}

function removePickListItemByIndex(index) {
    if (!AppState.cart || index < 0 || index >= AppState.cart.length) return;

    AppState.cart.splice(index, 1);
    saveCart();
    renderPickList();
}

function clearCurrentCart() {
    AppState.cart = [];
    saveCart();
    renderPickList();
    showToast("Pick list cleared.");
}

function initSignatureCanvas() {
    sigCanvas = document.getElementById('signature-canvas');
    if (!sigCanvas) return;

    sigCanvas.width = sigCanvas.offsetWidth || 350;
    sigCanvas.height = sigCanvas.offsetHeight || 112;

    sigCtx = sigCanvas.getContext('2d');
    sigCtx.lineWidth = 2;
    sigCtx.lineCap = 'round';
    sigCtx.strokeStyle = '#0f172a';

    const startDraw = (e) => {
        isSigning = true;
        hasSignature = true;
        const pos = getCanvasPos(e);
        sigCtx.beginPath();
        sigCtx.moveTo(pos.x, pos.y);
        document.getElementById('sig-placeholder')?.classList.add('is-hidden');
    };

    const draw = (e) => {
        if (!isSigning) return;
        const pos = getCanvasPos(e);
        sigCtx.lineTo(pos.x, pos.y);
        sigCtx.stroke();
    };

    const stopDraw = () => { isSigning = false; };

    sigCanvas.addEventListener('mousedown', startDraw);
    sigCanvas.addEventListener('mousemove', draw);
    sigCanvas.addEventListener('mouseup', stopDraw);
    sigCanvas.addEventListener('mouseleave', stopDraw);

    sigCanvas.addEventListener('touchstart', (e) => { startDraw(e.touches[0]); e.preventDefault(); }, { passive: false });
    sigCanvas.addEventListener('touchmove', (e) => { draw(e.touches[0]); e.preventDefault(); }, { passive: false });
    sigCanvas.addEventListener('touchend', stopDraw);
}

function getCanvasPos(evt) {
    const rect = sigCanvas.getBoundingClientRect();
    const scaleX = sigCanvas.width / (rect.width || 1);
    const scaleY = sigCanvas.height / (rect.height || 1);
    return {
        x: (evt.clientX - rect.left) * scaleX,
        y: (evt.clientY - rect.top) * scaleY
    };
}

function clearSignature() {
    if (sigCtx && sigCanvas) {
        sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
        hasSignature = false;
        document.getElementById('sig-placeholder')?.classList.remove('is-hidden');
    }
}

async function finalizeCheckout() {
    const name = document.getElementById('officer-member-name')?.value?.trim();
    const phone = document.getElementById('officer-member-phone')?.value?.trim();
    const email = document.getElementById('officer-member-email')?.value?.trim();
    const checkoutBtn = document.getElementById('btn-checkout');

    if (!AppState.currentUser?.uid) {
        if (window.showAlert) {
            window.showAlert("Sign In Required", "Please sign in to your EquipShare account before submitting a checkout request.", "warning");
        }
        openAuthModal();
        return;
    }

    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '');
    const phoneDigits = (phone || '').replace(/\D/g, '');

    if (!name || !isValidEmail || phoneDigits.length < 7) {
        if (window.showAlert) {
            window.showAlert(
                "Valid Contact Info Required",
                "Please enter a valid Full Name, Email Address, and 7+ digit Phone Number before confirming checkout.",
                "error"
            );
        }
        return;
    }

    if (!hasSignature) {
        if (window.showAlert) {
            window.showAlert("Signature Required", "Please sign inside the signature box before confirming checkout.", "warning");
        }
        return;
    }

    if (!AppState.cart || AppState.cart.length === 0) {
        if (window.showAlert) {
            window.showAlert("Cart Is Empty", "Add items before checking out.", "error");
        }
        return;
    }

    const memberData = {
        uid: AppState.currentUser.uid,
        fullName: name,
        email: email,
        phone: phone
    };

    try {
        if (checkoutBtn) {
            checkoutBtn.disabled = true;
            checkoutBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Processing Order...`;
        }

        await requestSupplyItemsBatch(AppState.cart, memberData);

        AppState.cart = [];
        saveCart();
        window.dispatchEvent(new CustomEvent('cart-updated'));

        showToast("Equipment requested for " + name);
        window.location.href = '/pages/confirmation.html';
    } catch (err) {
        console.error("Checkout error:", err);
        if (window.showAlert) {
            window.showAlert("Failed to Complete Request", err.message, "error");
        } else {
            alert(`Failed to complete request: ${err.message}`);
        }
    } finally {
        if (checkoutBtn) {
            checkoutBtn.disabled = false;
            checkoutBtn.innerHTML = `<i class="fa-solid fa-file-signature"></i> Confirm Checkout &amp; Issue`;
        }
    }
}