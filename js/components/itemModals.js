// /js/components/itemModals.js
import { AppState, showToast } from '/js/state.js';
import {
    createSupplyItem, updateSupplyItem, deleteSupplyItem,
    issueSupplyItemToMember, getAllUsers, normalizeSizeKey
} from '/js/firebase-db.js';
import {
    DEFAULT_CATEGORIES, SIZE_PRESETS,
    formatLocationCode, isValidLocationCode, formatSizeDisplay, getItemCategories
} from '/js/modules/itemHelpers.js';

let activeConfirmCallback = null;
let activeDirectIssueItem = null;
let modalCallbacks = { onSaved: null, onDeleted: null, onIssued: null, getAllItems: () => AppState.supply || [] };
let listenersInitialized = false;

export function setupItemModals(callbacks = {}) {
    modalCallbacks = { ...modalCallbacks, ...callbacks };
    ensureConfirmModal();
    if (listenersInitialized) return;
    listenersInitialized = true;

    document.addEventListener('click', async (e) => {
        if (e.target.closest('#btn-close-item-modal, #btn-cancel-item-modal, #btn-close-direct-issue-modal, #btn-cancel-direct-issue-modal')) {
            closeItemModals();
        } else if (e.target.id === 'item-modal' || e.target.id === 'direct-issue-modal') {
            closeItemModals();
        } else if (e.target.closest('#btn-add-new-category')) {
            const input = document.getElementById('input-new-category');
            const newCat = input?.value.trim();
            if (!newCat) return;
            const selected = getSelectedCategoriesFromForm();
            if (!selected.includes(newCat)) selected.push(newCat);
            renderCategoryCheckboxes(selected);
            if (input) input.value = '';
            showToast(`Added category: ${newCat}`);
        } else if (e.target.closest('#btn-toggle-cat-edit')) {
            const checkboxesEl = document.getElementById('category-checkboxes-container');
            const editorEl = document.getElementById('category-inline-editor');
            const labelEl = document.getElementById('label-cat-edit-toggle');
            if (!checkboxesEl || !editorEl) return;

            const isOpening = editorEl.classList.contains('is-hidden');
            if (isOpening) {
                const selected = getSelectedCategoriesFromForm();
                const allCats = Array.from(
                    document.querySelectorAll('input[name="form-category-checkbox"]')
                ).map(cb => cb.value);

                editorEl.innerHTML = allCats.map(cat => `
                    <div class="inline-cat-row" style="display:flex; gap:0.4rem; align-items:center;">
                        <input type="text"
                               value="${cat.replace(/"/g, '&quot;')}"
                               data-orig-cat="${cat.replace(/"/g, '&quot;')}"
                               data-was-checked="${selected.includes(cat)}"
                               class="form-input inline-cat-input"
                               style="flex:1;">
                        <button type="button" data-action="remove-inline-cat" class="drawer-item__remove" title="Remove category">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                `).join('');

                checkboxesEl.classList.add('is-hidden');
                editorEl.classList.remove('is-hidden');
                if (labelEl) labelEl.textContent = 'Done Editing';
            } else {
                const nextSelected = [];
                const nextAll = [];

                editorEl.querySelectorAll('.inline-cat-input').forEach(inp => {
                    const newName = inp.value.trim();
                    if (!newName) return;
                    if (!nextAll.includes(newName)) nextAll.push(newName);
                    if (inp.dataset.wasChecked === 'true' && !nextSelected.includes(newName)) {
                        nextSelected.push(newName);
                    }
                });

                renderCategoryCheckboxes(nextSelected, nextAll);
                editorEl.classList.add('is-hidden');
                checkboxesEl.classList.remove('is-hidden');
                if (labelEl) labelEl.textContent = 'Edit Names';
            }
        } else if (e.target.closest('[data-action="remove-inline-cat"]')) {
            e.target.closest('.inline-cat-row')?.remove();
        } else if (e.target.closest('#btn-delete-item-modal')) {
            const docId = document.getElementById('form-doc-id')?.value;
            const title = document.getElementById('form-title')?.value || 'this item';
            if (!docId) return;
            openConfirmModal({
                title: 'Delete Supply Item?',
                message: `Permanently delete <strong>${title}</strong> from inventory? This cannot be undone.`,
                confirmLabel: 'Delete Item',
                onConfirm: async () => {
                    await deleteSupplyItem(docId);
                    closeItemModals();
                    showToast(`Deleted "${title}" from inventory.`);
                    if (modalCallbacks.onDeleted) await modalCallbacks.onDeleted(docId);
                }
            });
        } else if (e.target.closest('[data-action="remove-size-row"]')) {
            const row = e.target.closest('.size-input-row');
            if (document.querySelectorAll('.size-input-row').length > 1) row.remove();
            else showToast("An item must have at least one size entry.");
        } else if (e.target.closest('#btn-add-size-row')) {
            const currentStock = getStockMapFromFormRows();
            currentStock[`SZ_${Object.keys(currentStock).length + 1}`] = 0;
            renderSizeFormRows(currentStock);
        } else if (e.target.closest('#preset-s-m-l')) renderSizeFormRows(SIZE_PRESETS.sml, true);
        else if (e.target.closest('#preset-hats')) renderSizeFormRows(SIZE_PRESETS.hats, true);
        else if (e.target.closest('#preset-ocp')) renderSizeFormRows(SIZE_PRESETS.ocp, true);
        else if (e.target.closest('#preset-female')) renderSizeFormRows(SIZE_PRESETS.female, true);
        else if (e.target.closest('#preset-dress-shirts')) renderSizeFormRows(SIZE_PRESETS.shirts, true);
    });

    document.addEventListener('change', (e) => {
        if (e.target.id === 'form-image-file') {
            const file = e.target.files?.[0];
            if (!file) return;
            const pathInput = document.getElementById('form-image-path');
            const imgPreview = document.getElementById('modal-image-preview');
            const reader = new FileReader();
            reader.onload = (ev) => {
                if (pathInput) pathInput.value = ev.target.result;
                if (imgPreview) {
                    imgPreview.src = ev.target.result;
                    imgPreview.classList.remove('is-hidden');
                }
            };
            reader.readAsDataURL(file);
        }
    });

    document.addEventListener('input', (e) => {
        if (e.target.id === 'form-image-path') {
            const imgPreview = document.getElementById('modal-image-preview');
            if (!imgPreview) return;
            imgPreview.src = e.target.value || '';
            imgPreview.classList.toggle('is-hidden', !e.target.value);
        }
    });

    document.addEventListener('blur', (e) => {
        if (e.target.id === 'form-location-code') e.target.value = formatLocationCode(e.target.value);
    }, true);

    document.addEventListener('submit', async (e) => {
        if (e.target.closest('#item-form')) {
            e.preventDefault();
            await handleItemFormSubmit();
        } else if (e.target.closest('#direct-issue-form')) {
            e.preventDefault();
            await handleDirectIssueSubmit();
        }
    });
}

function ensureConfirmModal() {
    if (document.getElementById('shared-confirm-modal')) return;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
        <div id="shared-confirm-modal" class="modal-backdrop is-hidden no-print" role="dialog" aria-modal="true">
            <div class="alert-dialog">
                <div class="alert-dialog__icon alert-dialog__icon--error"><i class="fa-solid fa-trash-can"></i></div>
                <div class="alert-dialog__body">
                    <h3 id="shared-confirm-title" class="alert-dialog__title">Confirm Action</h3>
                    <p id="shared-confirm-msg" class="alert-dialog__message"></p>
                </div>
                <div class="modal-footer" style="border-top:none; padding:0.25rem 0 0; justify-content:center;">
                    <button type="button" id="btn-shared-confirm-cancel" class="btn btn--neu">Cancel</button>
                    <button type="button" id="btn-shared-confirm-ok" class="btn btn--danger">Confirm</button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(wrapper.firstElementChild);

    const modal = document.getElementById('shared-confirm-modal');
    const close = () => { modal?.classList.add('is-hidden'); activeConfirmCallback = null; };
    document.getElementById('btn-shared-confirm-cancel')?.addEventListener('click', close);
    modal?.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('is-hidden')) close();
    });
    document.getElementById('btn-shared-confirm-ok')?.addEventListener('click', async () => {
        const fn = activeConfirmCallback;
        const okBtn = document.getElementById('btn-shared-confirm-ok');
        if (!fn) return close();
        const orig = okBtn.innerHTML;
        try {
            okBtn.disabled = true;
            okBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Working...`;
            await fn();
            close();
        } catch (err) {
            close();
            if (window.showAlert) window.showAlert("Action Failed", err.message, "error");
        } finally {
            okBtn.disabled = false;
            okBtn.innerHTML = orig;
        }
    });
}

export function openConfirmModal({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', onConfirm }) {
    document.getElementById('shared-confirm-title').textContent = title;
    document.getElementById('shared-confirm-msg').innerHTML = message;
    document.getElementById('btn-shared-confirm-ok').textContent = confirmLabel;
    activeConfirmCallback = onConfirm;
    document.getElementById('shared-confirm-modal')?.classList.remove('is-hidden');
}

export function openItemModal(item = null) {
    const modal = document.getElementById('item-modal');
    if (!modal) return;

    document.getElementById('category-inline-editor')?.classList.add('is-hidden');
    document.getElementById('category-checkboxes-container')?.classList.remove('is-hidden');
    const labelToggle = document.getElementById('label-cat-edit-toggle');
    if (labelToggle) labelToggle.textContent = 'Edit Names';

    const imgPreview = document.getElementById('modal-image-preview');
    const hideCheckbox = document.getElementById('form-hide-from-catalog');
    const pairsCheckbox = document.getElementById('form-sold-in-pairs');
    const deleteBtn = document.getElementById('btn-delete-item-modal');
    const thresholdInput = document.getElementById('form-low-stock-threshold');

    if (item) {
        document.getElementById('modal-title').textContent = 'Edit Item';
        document.getElementById('form-doc-id').value = item.id || item.docId || '';
        document.getElementById('form-location-code').value = item.locationCode || '';
        document.getElementById('form-location').value = item.location || '';
        document.getElementById('form-title').value = item.title || '';
        document.getElementById('form-price').value = item.price || '';
        if (thresholdInput) thresholdInput.value = item.lowStockThreshold ?? '';
        if (hideCheckbox) hideCheckbox.checked = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        if (pairsCheckbox) pairsCheckbox.checked = Boolean(item.soldInPairs);

        renderCategoryCheckboxes(getItemCategories(item));
        renderSizeFormRows(item.stock || { "OS": 0 });
        deleteBtn?.classList.remove('is-hidden');

        const imgVal = item.image || '';
        document.getElementById('form-image-path').value = imgVal;
        if (imgPreview) {
            imgPreview.src = imgVal;
            imgPreview.classList.toggle('is-hidden', !imgVal);
        }
        document.getElementById('form-vanguard-url').value = item.vanguardUrl || '';
    } else {
        document.getElementById('modal-title').textContent = 'Add New Item';
        document.getElementById('form-doc-id').value = '';
        document.getElementById('item-form')?.reset();
        if (thresholdInput) thresholdInput.value = '';
        if (hideCheckbox) hideCheckbox.checked = false;
        if (pairsCheckbox) pairsCheckbox.checked = false;
        renderCategoryCheckboxes([]);
        renderSizeFormRows({ "OS": 1 });
        deleteBtn?.classList.add('is-hidden');
        imgPreview?.classList.add('is-hidden');
    }

    modal.classList.remove('is-hidden');
}

export async function openDirectIssueModal(item) {
    const modal = document.getElementById('direct-issue-modal');
    if (!modal || !item) return;
    activeDirectIssueItem = item;

    const titleEl = document.getElementById('direct-issue-item-title');
    if (titleEl) titleEl.textContent = `${item.title || 'Untitled Item'} (${item.locationCode || 'N/A'})`;

    const sizeSelect = document.getElementById('direct-issue-size-select');
    if (sizeSelect) {
        sizeSelect.innerHTML = Object.entries(item.stock || { "OS": 0 })
            .map(([sz, qty]) => `<option value="${sz}" ${qty <= 0 ? 'disabled' : ''}>${formatSizeDisplay(sz)} (${qty} available)</option>`)
            .join('');
    }

    const memberSelect = document.getElementById('direct-issue-member-select');
    try {
        const users = await getAllUsers();
        if (memberSelect) {
            memberSelect.innerHTML = `<option value="">-- Select Member --</option>` +
                (users || []).map(u => {
                    const name = u.fullName || u.email || 'Unnamed Member';
                    return `<option value="${u.uid || u.id}" data-name="${name}" data-email="${u.email || ''}">${name}</option>`;
                }).join('');
        }
    } catch {
        if (memberSelect) memberSelect.innerHTML = `<option value="">Error loading members</option>`;
    }

    modal.classList.remove('is-hidden');
}

export function closeItemModals() {
    document.getElementById('item-modal')?.classList.add('is-hidden');
    document.getElementById('direct-issue-modal')?.classList.add('is-hidden');
}

function renderSizeFormRows(stockMap = { "OS": 0 }, mergeWithExisting = false) {
    const container = document.getElementById('size-rows-container');
    if (!container) return;

    let target = { ...stockMap };
    if (mergeWithExisting) {
        const current = getStockMapFromFormRows();
        if (current["OS"] === 0 && Object.keys(stockMap).length > 0 && !stockMap["OS"]) delete current["OS"];
        target = {};
        new Set([...Object.keys(current), ...Object.keys(stockMap)]).forEach(sz => {
            target[sz] = current[sz] !== undefined ? current[sz] : (stockMap[sz] || 0);
        });
    }

    const entries = Object.entries(target);
    if (entries.length === 0) entries.push(["OS", 0]);

    container.innerHTML = entries.map(([size, qty]) => `
        <div class="size-input-row">
            <div style="flex:1;">
                <input type="text" value="${formatSizeDisplay(size)}" class="form-input size-label-input font-mono" style="text-transform:uppercase; font-weight:700;" placeholder="Size (e.g. S, M, L, OS)">
            </div>
            <div style="width:4.5rem;">
                <input type="number" min="0" value="${qty}" class="form-input size-qty-input" style="text-align:center; font-weight:700;" title="Quantity">
            </div>
            <button type="button" data-action="remove-size-row" class="drawer-item__remove" title="Remove Size"><i class="fa-solid fa-trash-can"></i></button>
        </div>
    `).join('');
}

function getStockMapFromFormRows() {
    const stockMap = {};
    document.querySelectorAll('.size-input-row').forEach(row => {
        const size = normalizeSizeKey(row.querySelector('.size-label-input')?.value || "OS");
        const qty = parseInt(row.querySelector('.size-qty-input')?.value, 10);
        if (size) stockMap[size] = (stockMap[size] || 0) + (!isNaN(qty) && qty >= 0 ? qty : 0);
    });
    return Object.keys(stockMap).length > 0 ? stockMap : { "OS": 0 };
}

function renderCategoryCheckboxes(selected = [], customList = null) {
    const container = document.getElementById('category-checkboxes-container');
    if (!container) return;

    const allCats = customList
        ? new Set(customList)
        : new Set(DEFAULT_CATEGORIES);

    if (!customList) {
        (modalCallbacks.getAllItems() || []).forEach(it => getItemCategories(it).forEach(c => allCats.add(c)));
    }
    selected.forEach(c => allCats.add(c));

    container.innerHTML = Array.from(allCats).map(cat => `
        <label class="pill-toggle">
            <input type="checkbox" name="form-category-checkbox" value="${cat}" ${selected.includes(cat) ? 'checked' : ''}>
            <span>${cat}</span>
        </label>
    `).join('');
}

function getSelectedCategoriesFromForm() {
    return Array.from(document.querySelectorAll('input[name="form-category-checkbox"]:checked')).map(cb => cb.value);
}

async function handleItemFormSubmit() {
    const docId = document.getElementById('form-doc-id').value;
    const formattedTag = formatLocationCode(document.getElementById('form-location-code').value);
    document.getElementById('form-location-code').value = formattedTag;

    if (!isValidLocationCode(formattedTag)) {
        if (window.showAlert) window.showAlert("Invalid Location Tag format!", "Please use 2 letters followed by 2 numbers (e.g. AA-00 or A1-04).", "error");
        return;
    }

    const rawThreshold = document.getElementById('form-low-stock-threshold')?.value;
    const lowStockThreshold = rawThreshold !== '' && rawThreshold !== undefined
        ? Math.max(0, parseInt(rawThreshold, 10) || 0)
        : null;

    const itemData = {
        locationCode: formattedTag,
        location: document.getElementById('form-location').value,
        title: document.getElementById('form-title').value,
        price: parseFloat(document.getElementById('form-price').value) || 0,
        lowStockThreshold,
        soldInPairs: Boolean(document.getElementById('form-sold-in-pairs')?.checked),
        categories: getSelectedCategoriesFromForm().length ? getSelectedCategoriesFromForm() : ["General"],
        stock: getStockMapFromFormRows(),
        hideFromCatalog: Boolean(document.getElementById('form-hide-from-catalog')?.checked),
        image: document.getElementById('form-image-path').value.trim(),
        vanguardUrl: document.getElementById('form-vanguard-url').value.trim()
    };

    try {
        if (docId) await updateSupplyItem(docId, itemData);
        else await createSupplyItem(itemData);
        closeItemModals();
        showToast("Supply item saved!");
        if (modalCallbacks.onSaved) await modalCallbacks.onSaved();
    } catch (err) {
        if (window.showAlert) window.showAlert("Failed to save item", err.message, "error");
    }
}

async function handleDirectIssueSubmit() {
    if (!activeDirectIssueItem) return;
    const memberSelect = document.getElementById('direct-issue-member-select');
    const selectedOption = memberSelect.options[memberSelect.selectedIndex];
    const sizeSelect = document.getElementById('direct-issue-size-select');
    const submitBtn = document.getElementById('btn-submit-direct-issue');

    if (!memberSelect.value) {
        if (window.showAlert) window.showAlert("Select Member", "Please select a member to receive gear.", "error");
        return;
    }

    const memberData = {
        uid: memberSelect.value,
        fullName: selectedOption.dataset.name,
        email: selectedOption.dataset.email
    };

    try {
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Issuing...`;
        }
        await issueSupplyItemToMember(activeDirectIssueItem.id, memberData, sizeSelect.value);
        closeItemModals();
        showToast(`Issued gear to ${memberData.fullName}!`);
        if (modalCallbacks.onIssued) await modalCallbacks.onIssued();
    } catch (err) {
        if (window.showAlert) window.showAlert("Issue Failed", err.message, "error");
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Confirm &amp; Issue Gear`;
        }
    }
}