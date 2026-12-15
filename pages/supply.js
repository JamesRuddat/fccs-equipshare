// /pages/supply.js - Pending Member Equipment Requests & Hand-Out Queue (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    issueSupplyItem,
    cancelPendingRequest,
    getAllPendingRequests
} from '/js/firebase-db.js';

let activeConfirmCallback = null;

document.addEventListener('DOMContentLoaded', () => {
    setupConfirmModal();
    setupQueueEvents();

    initAuth(async (user) => {
        AppState.currentUser = user;
        await refreshPendingRequests();
    });
});

function formatSizeDisplay(sizeKey) {
    return sizeKey === "OS" ? "One Size" : sizeKey;
}

/* --- STYLED NEUMORPHIC CONFIRMATION MODAL --- */
function setupConfirmModal() {
    let modal = document.getElementById('supply-confirm-modal');
    if (!modal) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = `
            <div id="supply-confirm-modal" class="modal-backdrop is-hidden no-print" role="dialog" aria-modal="true" aria-labelledby="supply-confirm-title">
                <div class="alert-dialog">
                    <div class="alert-dialog__icon alert-dialog__icon--warning">
                        <i class="fa-solid fa-rotate-left"></i>
                    </div>
                    <div class="alert-dialog__body">
                        <h3 id="supply-confirm-title" class="alert-dialog__title">Cancel Order Request?</h3>
                        <p id="supply-confirm-msg" class="alert-dialog__message"></p>
                    </div>
                    <div class="modal-footer" style="border-top:none; padding:0.25rem 0 0; justify-content:center;">
                        <button type="button" id="btn-supply-confirm-cancel" class="btn btn--neu">Keep Request</button>
                        <button type="button" id="btn-supply-confirm-ok" class="btn btn--amber">Cancel Request</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(wrapper.firstElementChild);
        modal = document.getElementById('supply-confirm-modal');
    }

    const closeConfirm = () => {
        modal?.classList.add('is-hidden');
        activeConfirmCallback = null;
    };

    document.getElementById('btn-supply-confirm-cancel')?.addEventListener('click', closeConfirm);
    modal?.addEventListener('click', (e) => {
        if (e.target === modal) closeConfirm();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('is-hidden')) {
            closeConfirm();
        }
    });

    document.getElementById('btn-supply-confirm-ok')?.addEventListener('click', async () => {
        const fn = activeConfirmCallback;
        const okBtn = document.getElementById('btn-supply-confirm-ok');
        if (!fn) {
            closeConfirm();
            return;
        }

        const originalHtml = okBtn?.innerHTML || 'Cancel Request';
        try {
            if (okBtn) {
                okBtn.disabled = true;
                okBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Working...`;
            }
            await fn();
            closeConfirm();
        } catch (err) {
            closeConfirm();
            if (window.showAlert) window.showAlert("Action Failed", err.message, "error");
        } finally {
            if (okBtn) {
                okBtn.disabled = false;
                okBtn.innerHTML = originalHtml;
            }
        }
    });
}

function openCancelConfirmModal(message, onConfirm) {
    const modal = document.getElementById('supply-confirm-modal');
    const msgEl = document.getElementById('supply-confirm-msg');
    if (!modal || !msgEl) return;

    msgEl.innerHTML = message;
    activeConfirmCallback = onConfirm;
    modal.classList.remove('is-hidden');
}

/* --- LOAD & RENDER PENDING REQUESTS --- */
async function refreshPendingRequests() {
    try {
        const pendingRequests = await getAllPendingRequests().catch(() => []);
        AppState.pendingRequests = pendingRequests || [];
        renderPendingOrdersQueue();
    } catch (err) {
        console.error("Error refreshing pending requests:", err);
    }
}

function setupQueueEvents() {
    document.getElementById('pending-search-input')?.addEventListener('input', renderPendingOrdersQueue);

    document.getElementById('pending-orders-table-body')?.addEventListener('click', async (e) => {
        const confirmBtn = e.target.closest('[data-action="confirm-issue"]');
        const deleteBtn = e.target.closest('[data-action="delete-request"]');

        if (confirmBtn) {
            const issueRecordId = confirmBtn.dataset.issueId;
            try {
                confirmBtn.disabled = true;
                await issueSupplyItem(issueRecordId);
                await refreshPendingRequests();
                showToast("Item marked as ISSUED and linked to member!");
            } catch (err) {
                confirmBtn.disabled = false;
                if (window.showAlert) window.showAlert("Failed to issue item", err.message, "error");
            }
        } else if (deleteBtn) {
            const issueRecordId = deleteBtn.dataset.issueId;
            const req = (AppState.pendingRequests || []).find(r => r.id === issueRecordId);
            const itemLabel = req
                ? `<strong>${req.title}</strong> for <strong>${req.issuedToName || 'Member'}</strong>`
                : 'this order request';

            openCancelConfirmModal(
                `Cancel ${itemLabel} and return the item back to available squadron stock?`,
                async () => {
                    await cancelPendingRequest(issueRecordId);
                    await refreshPendingRequests();
                    showToast("Order request canceled and stock returned.");
                }
            );
        }
    });
}

function renderPendingOrdersQueue() {
    const container = document.getElementById('pending-orders-table-body');
    const countEl = document.getElementById('pending-queue-count');
    if (!container) return;

    const searchTerm = (document.getElementById('pending-search-input')?.value || '').toLowerCase().trim();
    const allPending = AppState.pendingRequests || [];

    if (countEl) countEl.textContent = allPending.length;

    const filtered = allPending.filter(req => {
        if (!searchTerm) return true;
        return String(req.locationCode || '').toLowerCase().includes(searchTerm) ||
               String(req.title || '').toLowerCase().includes(searchTerm) ||
               String(req.issuedToName || '').toLowerCase().includes(searchTerm) ||
               String(req.issuedToEmail || '').toLowerCase().includes(searchTerm) ||
               String(req.issuedToPhone || '').toLowerCase().includes(searchTerm);
    });

    if (filtered.length === 0) {
        container.innerHTML = `<tr><td colspan="6" class="table-empty-cell">No pending requests. All orders handed out!</td></tr>`;
        return;
    }

    container.innerHTML = filtered.map(req => `
        <tr>
            <td class="font-mono"><strong>${req.locationCode || 'N/A'}</strong></td>
            <td><strong>${req.title || 'Untitled Item'}</strong></td>
            <td>
                <div><strong>${req.issuedToName || 'Member'}</strong></div>
                <div style="font-size:0.6875rem; color:var(--text-subtle);">${req.issuedToEmail || ''}</div>
            </td>
            <td class="font-mono" style="font-size:0.75rem;">${req.issuedToPhone || 'N/A'}</td>
            <td class="font-mono">${formatSizeDisplay(req.size || 'OS')}</td>
            <td style="text-align:right;">
                <div class="table-actions">
                    <button type="button" data-action="confirm-issue" data-issue-id="${req.id}" class="btn btn--primary">
                        <i class="fa-solid fa-hand-holding"></i> Hand Out
                    </button>
                    <button type="button" data-action="delete-request" data-issue-id="${req.id}" class="btn btn--danger" title="Cancel Request">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </td>
        </tr>
    `).join('');
}