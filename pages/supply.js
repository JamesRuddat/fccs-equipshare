// /pages/supply.js - Pending Member Equipment Requests, Hand-Out Queue & Supply Stats (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    db,
    issueSupplyItem,
    cancelPendingRequest,
    getAllPendingRequests,
    getAllIssuedEquipment
} from '/js/firebase-db.js';
import {
    collection,
    getDocs
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

let activeConfirmCallback = null;

document.addEventListener('DOMContentLoaded', () => {
    setupConfirmModal();
    setupQueueEvents();

    initAuth(async (user) => {
        AppState.currentUser = user;
        await Promise.all([
            refreshPendingRequests(),
            refreshSupplyStats()
        ]);
    });
});

function formatSizeDisplay(sizeKey) {
    return sizeKey === "OS" ? "One Size" : sizeKey;
}

function toDateObj(ts) {
    if (!ts) return null;
    try {
        return typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    } catch {
        return null;
    }
}

function formatMonthLabel(monthKey) {
    if (!monthKey || monthKey === 'Unknown') return 'Unknown';
    const [year, month] = monthKey.split('-');
    const date = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1);
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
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
                await Promise.all([refreshPendingRequests(), refreshSupplyStats()]);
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

/* --- SUPPLY STATS, MONTHLY ISSUANCE, VIEWS & REMOVAL LOG --- */
async function refreshSupplyStats() {
    try {
        const [issuedItems, logsSnap, statsSnap] = await Promise.all([
            getAllIssuedEquipment().catch(() => []),
            getDocs(collection(db, "supply_logs")).catch(() => null),
            getDocs(collection(db, "item_stats")).catch(() => null)
        ]);

        const logs = logsSnap ? logsSnap.docs.map(d => ({ id: d.id, ...d.data() })) : [];
        const viewsList = statsSnap ? statsSnap.docs.map(d => ({ id: d.id, ...d.data() })) : [];

        renderMonthlyIssuedStats(issuedItems || []);
        renderMostViewedItems(viewsList);
        renderRemovalLogs(logs);
    } catch (err) {
        console.warn("Could not load supply stats:", err);
    }
}

function renderMonthlyIssuedStats(issuedItems) {
    const monthlyTbody = document.getElementById('stats-monthly-tbody');
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const monthMap = new Map();
    let totalValueLoaned = 0;

    issuedItems.forEach(item => {
        const price = parseFloat(item.price) || 0;
        totalValueLoaned += price;

        const d = toDateObj(item.issuedAt || item.requestedAt);
        const key = d
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            : 'Unknown';

        if (!monthMap.has(key)) {
            monthMap.set(key, { count: 0, value: 0 });
        }
        const entry = monthMap.get(key);
        entry.count += 1;
        entry.value += price;
    });

    const currentMonthData = monthMap.get(currentMonthKey) || { count: 0, value: 0 };

    const monthCountEl = document.getElementById('stat-issued-month');
    const monthLabelEl = document.getElementById('stat-issued-month-label');
    const totalCountEl = document.getElementById('stat-total-issued');
    const totalValEl = document.getElementById('stat-total-issued-value');

    if (monthCountEl) monthCountEl.textContent = currentMonthData.count;
    if (monthLabelEl) monthLabelEl.textContent = formatMonthLabel(currentMonthKey);
    if (totalCountEl) totalCountEl.textContent = issuedItems.length;
    if (totalValEl) totalValEl.textContent = `$${totalValueLoaned.toFixed(2)} value on loan`;

    if (!monthlyTbody) return;

    const sortedMonths = Array.from(monthMap.entries()).sort((a, b) => b[0].localeCompare(a[0]));
    if (sortedMonths.length === 0) {
        monthlyTbody.innerHTML = `<tr><td colspan="3" class="table-empty-cell">No issued items recorded yet.</td></tr>`;
        return;
    }

    monthlyTbody.innerHTML = sortedMonths.map(([monthKey, stats]) => `
        <tr>
            <td><strong>${formatMonthLabel(monthKey)}</strong></td>
            <td class="font-mono">${stats.count} ${stats.count === 1 ? 'item' : 'items'}</td>
            <td style="text-align:right;" class="font-mono"><strong>$${stats.value.toFixed(2)}</strong></td>
        </tr>
    `).join('');
}

function renderMostViewedItems(viewsList) {
    const tbody = document.getElementById('stats-views-tbody');
    const topItemEl = document.getElementById('stat-top-item');
    const topViewsEl = document.getElementById('stat-top-item-views');

    const sorted = [...viewsList].sort((a, b) => (b.views || 0) - (a.views || 0));

    if (sorted.length > 0 && (sorted[0].views || 0) > 0) {
        if (topItemEl) topItemEl.textContent = sorted[0].title || sorted[0].itemId || 'Item';
        if (topViewsEl) topViewsEl.textContent = `${sorted[0].views} ${sorted[0].views === 1 ? 'view' : 'views'}`;
    } else {
        if (topItemEl) topItemEl.textContent = '--';
        if (topViewsEl) topViewsEl.textContent = 'No views recorded yet';
    }

    if (!tbody) return;

    if (sorted.length === 0) {
        tbody.innerHTML = `<tr><td colspan="2" class="table-empty-cell">No item views recorded yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = sorted.slice(0, 10).map(item => `
        <tr>
            <td><strong>${item.title || item.itemId || 'Untitled Item'}</strong></td>
            <td style="text-align:right;" class="font-mono">
                <span class="badge badge--in">${item.views || 0}</span>
            </td>
        </tr>
    `).join('');
}

function renderRemovalLogs(logs) {
    const tbody = document.getElementById('stats-logs-tbody');
    if (!tbody) return;

    const sorted = [...logs].sort((a, b) => {
        const da = toDateObj(a.timestamp)?.getTime() || 0;
        const db = toDateObj(b.timestamp)?.getTime() || 0;
        return db - da;
    });

    if (sorted.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="table-empty-cell">No removed or archived supply items logged yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = sorted.slice(0, 50).map(log => {
        const d = toDateObj(log.timestamp);
        const dateStr = d
            ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
            : 'Recent';
        const badgeClass = log.action === 'DELETED' || log.action === 'BULK_REMOVED'
            ? 'badge--low'
            : 'badge--neutral';

        return `
            <tr>
                <td style="color:var(--text-muted);">${dateStr}</td>
                <td class="font-mono"><strong>${log.locationCode || 'N/A'}</strong></td>
                <td><strong>${log.title || 'Untitled Item'}</strong></td>
                <td><span class="badge ${badgeClass}">${(log.action || 'REMOVED').replace(/_/g, ' ')}</span></td>
                <td style="text-align:right;" class="font-mono">
                    ${log.qty || 1}x &bull; $${(parseFloat(log.price) || 0).toFixed(2)}
                </td>
            </tr>
        `;
    }).join('');
}