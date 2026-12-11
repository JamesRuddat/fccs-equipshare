// /js/return.js - Enhanced Return & Item Inspection Console (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import { getAllIssuedEquipment, checkinSupplyItem } from '/js/firebase-db.js';

const selectedIssueIds = new Set();

document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();

    initAuth(async (user) => {
        AppState.currentUser = user;
        await loadOutstandingSupply();
    });
});

async function loadOutstandingSupply() {
    try {
        const items = await getAllIssuedEquipment();
        AppState.issuedItems = items || [];
        selectedIssueIds.clear();
        updateBatchButtonState();

        const currentQuery = document.getElementById('return-search-input')?.value.trim().toLowerCase() || '';
        renderReturnList(currentQuery);
    } catch (err) {
        console.error("Failed to load issued equipment:", err);
        showToast("Error loading outstanding items.");
    }
}

function setupEventListeners() {
    const searchInput = document.getElementById('return-search-input');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            renderReturnList(searchInput.value.trim().toLowerCase());
        });
    }

    document.getElementById('btn-close-inspect-modal')?.addEventListener('click', closeInspectModal);
    document.getElementById('btn-cancel-inspect-modal')?.addEventListener('click', closeInspectModal);

    const inspectModal = document.getElementById('checkin-inspect-modal');
    inspectModal?.addEventListener('click', (e) => {
        if (e.target === inspectModal) closeInspectModal();
    });

    document.getElementById('checkin-inspect-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleInspectionSubmit();
    });

    document.getElementById('btn-clear-member-filter')?.addEventListener('click', () => {
        const input = document.getElementById('return-search-input');
        if (input) input.value = '';
        document.getElementById('member-summary-card')?.classList.add('is-hidden');
        renderReturnList();
    });

    document.getElementById('select-all-returns')?.addEventListener('change', (e) => {
        const checked = e.target.checked;
        document.querySelectorAll('.return-row-checkbox').forEach(cb => {
            cb.checked = checked;
            const id = cb.dataset.issueId;
            if (checked) selectedIssueIds.add(id);
            else selectedIssueIds.delete(id);
        });
        updateBatchButtonState();
    });

    document.getElementById('btn-batch-checkin')?.addEventListener('click', handleBatchCheckin);

    document.getElementById('return-items-list')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action="open-check-in"]');
        if (btn) {
            openInspectModal(btn.dataset.issueId);
            return;
        }

        const cb = e.target.closest('.return-row-checkbox');
        if (cb) {
            const id = cb.dataset.issueId;
            if (cb.checked) selectedIssueIds.add(id);
            else selectedIssueIds.delete(id);
            updateBatchButtonState();
        }
    });
}

function updateBatchButtonState() {
    const batchBtn = document.getElementById('btn-batch-checkin');
    const batchLabel = document.getElementById('batch-checkin-label');
    const count = selectedIssueIds.size;

    if (batchBtn) batchBtn.disabled = count === 0;
    if (batchLabel) batchLabel.textContent = `Batch Check-In (${count})`;
}

async function handleBatchCheckin() {
    if (selectedIssueIds.size === 0) return;

    const count = selectedIssueIds.size;
    if (!confirm(`Check in all ${count} selected item(s) and return them to shelf stock?`)) return;

    const batchBtn = document.getElementById('btn-batch-checkin');
    try {
        if (batchBtn) batchBtn.disabled = true;

        for (const issueId of Array.from(selectedIssueIds)) {
            const record = (AppState.issuedItems || []).find(i => i.id === issueId);
            if (record) {
                await checkinSupplyItem(issueId, record.supplyItemId || '', record.size || 'OS', 1);
            }
        }

        await loadOutstandingSupply();
        showToast(`Successfully checked in ${count} item(s)!`);
    } catch (err) {
        console.error("Batch check-in failed:", err);
        if (window.showAlert) window.showAlert("Batch Check-In Failed", err.message, "error");
    } finally {
        updateBatchButtonState();
    }
}

function renderReturnList(filterQuery = '') {
    const container = document.getElementById('return-items-list');
    const badge = document.getElementById('checked-out-count-badge');

    const outstandingItems = AppState.issuedItems || [];
    if (badge) badge.textContent = `${outstandingItems.length} Outstanding`;

    if (!container) return;

    const filteredItems = outstandingItems.filter(item => {
        if (!filterQuery) return true;
        const matchTitle = (item.title || '').toLowerCase().includes(filterQuery);
        const matchCode = (item.locationCode || '').toLowerCase().includes(filterQuery);
        const matchMember = (
            item.issuedToName || item.issuedToEmail || ''
        ).toLowerCase().includes(filterQuery);
        return matchTitle || matchCode || matchMember;
    });

    updateMemberCardSummary(filterQuery, filteredItems);

    if (filteredItems.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="7" class="table-empty-cell">
                    ${outstandingItems.length === 0 ? 'All supply items are currently checked into closet stock!' : 'No outstanding items match search criteria.'}
                </td>
            </tr>
        `;
        return;
    }

    container.innerHTML = filteredItems.map(item => {
        const memberName = item.issuedToName || 'Member / Unassigned';
        const memberEmail = item.issuedToEmail || 'N/A';
        const sizeOut = item.size === 'OS' ? 'Single Size' : (item.size || 'OS');
        const isChecked = selectedIssueIds.has(item.id) ? 'checked' : '';

        return `
            <tr>
                <td>
                    <input type="checkbox" data-issue-id="${item.id}" ${isChecked} class="return-row-checkbox">
                </td>
                <td class="font-mono" style="font-weight:800; color:var(--brand-primary);">${item.locationCode || 'N/A'}</td>
                <td><strong>${item.title || 'Untitled Item'}</strong></td>
                <td class="font-mono">
                    <strong>1x</strong> <span style="color:var(--text-muted);">(${sizeOut})</span>
                </td>
                <td>
                    <div style="font-weight:700;">${memberName}</div>
                    <div style="font-size:0.6875rem; color:var(--text-subtle);">${memberEmail}</div>
                </td>
                <td><span class="badge badge--issued">Issued Out</span></td>
                <td style="text-align:right;">
                    <button type="button" data-action="open-check-in" data-issue-id="${item.id}" class="btn btn--primary">
                        <i class="fa-solid fa-arrow-down-to-bracket"></i> Check In
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function updateMemberCardSummary(queryText, matchingItems) {
    const memberCard = document.getElementById('member-summary-card');
    if (!memberCard) return;

    const firstItem = matchingItems.find(i => i.issuedToName);

    if (queryText && firstItem) {
        const memberName = firstItem.issuedToName || 'Member';
        const memberEmail = firstItem.issuedToEmail || 'N/A';

        let totalLiability = 0;
        matchingItems.forEach(i => totalLiability += (parseFloat(i.price) || 0));

        document.getElementById('member-card-name').textContent = memberName;
        document.getElementById('member-card-email').textContent = memberEmail;
        document.getElementById('member-card-liability').textContent = `$${totalLiability.toFixed(2)} Owed`;
        memberCard.classList.remove('is-hidden');
    } else {
        memberCard.classList.add('is-hidden');
    }
}

function openInspectModal(issueRecordId) {
    const item = (AppState.issuedItems || []).find(i => i.id === issueRecordId);
    if (!item) return;

    const memberName = item.issuedToName || 'Member';
    const memberEmail = item.issuedToEmail || 'N/A';
    const sizeOut = item.size || 'OS';

    document.getElementById('inspect-item-id').value = item.supplyItemId || '';
    document.getElementById('inspect-location-code').value = issueRecordId;
    document.getElementById('inspect-tag-display').textContent = item.locationCode || 'N/A';
    document.getElementById('inspect-title-display').textContent = item.title || 'Untitled Item';
    document.getElementById('inspect-member-display').textContent = `Issued to: ${memberName} (${memberEmail})`;
    document.getElementById('inspect-returned-size').value = sizeOut;
    document.getElementById('inspect-condition').value = 'GOOD';
    document.getElementById('inspect-notes').value = '';

    const qtyInput = document.getElementById('inspect-quantity');
    if (qtyInput) {
        qtyInput.value = 1;
        qtyInput.max = 1;
    }

    document.getElementById('checkin-inspect-modal')?.classList.remove('is-hidden');
}

function closeInspectModal() {
    document.getElementById('checkin-inspect-modal')?.classList.add('is-hidden');
}

async function handleInspectionSubmit() {
    const supplyItemId = document.getElementById('inspect-item-id').value;
    const issueRecordId = document.getElementById('inspect-location-code').value;
    const size = document.getElementById('inspect-returned-size').value || 'OS';
    const qty = parseInt(document.getElementById('inspect-quantity').value, 10) || 1;
    const condition = document.getElementById('inspect-condition')?.value || 'GOOD';
    const submitBtn = document.getElementById('btn-submit-inspect');

    const restoreQty = condition === 'DAMAGED' ? 0 : qty;

    try {
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Processing...';
        }

        await checkinSupplyItem(issueRecordId, supplyItemId, size, restoreQty);

        await loadOutstandingSupply();
        closeInspectModal();
        showToast(
            condition === 'DAMAGED'
                ? 'Item closed out as DAMAGED (not returned to shelf stock).'
                : `Item (${qty}x ${size}) checked back into inventory!`
        );
    } catch (err) {
        console.error("Failed to check in item:", err);
        if (window.showAlert) window.showAlert("Check-in failed", err.message, "error");
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Confirm Check-In';
        }
    }
}