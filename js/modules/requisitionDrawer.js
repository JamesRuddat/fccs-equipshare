// /js/modules/requisitionDrawer.js - Booster Requisition Queue Drawer (Pure CSS)
import { AppState, saveRequisition, showToast } from '/js/state.js';

function syncRequisitionFormPayload(list) {
    const itemsField = document.getElementById('requisition-items-payload');
    const totalField = document.getElementById('requisition-total-payload');
    const nameField = document.getElementById('req-member-name');

    // Pre-fill Requested By if signed in and field is currently empty
    if (nameField && !nameField.value && AppState.currentUser) {
        const user = AppState.currentUser;
        nameField.value = user.email ? `${user.fullName || 'Member'} (${user.email})` : (user.fullName || '');
    }

    if (!list || list.length === 0) {
        if (itemsField) itemsField.value = '';
        if (totalField) totalField.value = '$0.00';
        return;
    }

    let grandTotal = 0;

    const lines = list.map((item, idx) => {
        const unitPrice = parseFloat(item.price || 0);
        const qty = parseInt(item.quantity, 10) || 1;
        const lineTotal = unitPrice * qty;
        grandTotal += lineTotal;

        const sizeText = item.selectedSize && item.selectedSize !== 'OS'
            ? ` | Size: ${item.selectedSize}`
            : '';

        return `${idx + 1}. ${item.title} [${item.locationCode || 'N/A'}${sizeText}] — Qty: ${qty} x $${unitPrice.toFixed(2)} = $${lineTotal.toFixed(2)}`;
    });

    if (itemsField) {
        itemsField.value = lines.join('\n');
    }
    if (totalField) {
        totalField.value = `$${grandTotal.toFixed(2)}`;
    }
}

export function addToRequisitionQueue(item, quantity = 1) {
    if (!AppState.requisition) AppState.requisition = [];

    const parsedQty = Math.max(1, parseInt(quantity, 10) || 1);
    const existingIndex = AppState.requisition.findIndex(r => r.locationCode === item.locationCode);

    if (existingIndex >= 0) {
        AppState.requisition[existingIndex].quantity += parsedQty;
    } else {
        AppState.requisition.push({
            locationCode: item.locationCode,
            title: item.title,
            price: item.price || 0,
            quantity: parsedQty
        });
    }

    saveRequisition();
    window.dispatchEvent(new CustomEvent('requisition-updated'));
    showToast(`Added ${parsedQty}x ${item.title} to Requisition Queue.`);
}

export function renderRequisitionDrawer() {
    const container = document.getElementById('requisition-items-container');
    const countEl = document.getElementById('requisition-drawer-count');
    const badgeEl = document.getElementById('requisition-badge');

    const list = AppState.requisition || [];
    const totalCount = list.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 1), 0);

    if (countEl) countEl.textContent = totalCount;
    if (badgeEl) badgeEl.textContent = totalCount;

    syncRequisitionFormPayload(list);

    if (!container) return;

    if (list.length === 0) {
        container.innerHTML = `<p class="drawer-empty">No items in requisition queue.</p>`;
        return;
    }

    container.innerHTML = list.map((item, index) => `
        <div class="drawer-item">
            <div class="drawer-item__info">
                <div class="drawer-item__top">
                    <span class="drawer-item__code font-mono">${item.locationCode || 'N/A'}</span>
                </div>
                <div class="drawer-item__title">${item.title}</div>
                <div class="drawer-item__est-cost">$${(parseFloat(item.price || 0) * item.quantity).toFixed(2)}</div>
            </div>

            <!-- Full-Width Bottom Controls -->
            <div class="drawer-item__actions">
                <div class="qty-stepper">
                    <button type="button" data-req-action="adjust-qty" data-req-index="${index}" data-delta="-1" class="qty-stepper__btn">-</button>
                    <span class="qty-stepper__val">${item.quantity}</span>
                    <button type="button" data-req-action="adjust-qty" data-req-index="${index}" data-delta="1" class="qty-stepper__btn">+</button>
                </div>

                <button type="button" data-req-action="remove-item" data-req-index="${index}" class="drawer-item__remove" title="Remove item">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        </div>
    `).join('');
}

export function setupRequisitionDrawer() {
    window.addEventListener('requisition-updated', () => {
        renderRequisitionDrawer();
    });

    document.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('#btn-requisition-toggle');
        const closeBtn = e.target.closest('#btn-close-requisition-drawer');
        const removeBtn = e.target.closest('[data-req-action="remove-item"]');
        const qtyBtn = e.target.closest('[data-req-action="adjust-qty"]');

        const drawer = document.getElementById('requisition-drawer');

        if (toggleBtn) {
            e.preventDefault();
            renderRequisitionDrawer();
            drawer?.classList.remove('hidden', 'is-hidden');
            return;
        }

        if (closeBtn) {
            e.preventDefault();
            drawer?.classList.add('is-hidden');
            return;
        }

        if (e.target === drawer) {
            drawer.classList.add('is-hidden');
            return;
        }

        if (removeBtn) {
            e.preventDefault();
            const index = parseInt(removeBtn.dataset.reqIndex, 10);
            if (AppState.requisition && index >= 0) {
                AppState.requisition.splice(index, 1);
                saveRequisition();
                window.dispatchEvent(new CustomEvent('requisition-updated'));
            }
            return;
        }

        if (qtyBtn) {
            e.preventDefault();
            const index = parseInt(qtyBtn.dataset.reqIndex, 10);
            const delta = parseInt(qtyBtn.dataset.delta, 10);

            if (AppState.requisition && index >= 0) {
                const newQty = (AppState.requisition[index].quantity || 1) + delta;
                if (newQty <= 0) {
                    AppState.requisition.splice(index, 1);
                } else {
                    AppState.requisition[index].quantity = newQty;
                }
                saveRequisition();
                window.dispatchEvent(new CustomEvent('requisition-updated'));
            }
            return;
        }
    });

    // Delegate form submit so it works even after partials hydrate dynamically
    document.addEventListener('submit', async (e) => {
        const reqForm = e.target.closest('#requisition-netlify-form');
        if (!reqForm) return;
        e.preventDefault();

        if (!AppState.requisition || AppState.requisition.length === 0) {
            showToast("Requisition list is empty!");
            return;
        }

        // Sync both hidden fields right before FormData captures them
        syncRequisitionFormPayload(AppState.requisition);

        const submitBtn = reqForm.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        const formData = new FormData(reqForm);

        try {
            const response = await fetch('/', {
                method: 'POST',
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams(formData).toString()
            });

            if (response.ok) {
                showToast("Requisition sent successfully!");
                AppState.requisition = [];
                saveRequisition();
                window.dispatchEvent(new CustomEvent('requisition-updated'));
                document.getElementById('requisition-drawer')?.classList.add('is-hidden');
                reqForm.reset();
            } else {
                throw new Error(`Submit failed with status: ${response.status}`);
            }
        } catch (err) {
            console.error("Netlify form error:", err);
            showToast("Failed to submit requisition.");
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });

    renderRequisitionDrawer();
}