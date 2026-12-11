// /js/supply.js - Supply Inventory Master Console & Dynamic Size Manager (Pure CSS)
import { AppState, showToast } from '/js/state.js';
import { initAuth } from '/js/auth.js';
import {
    getSupplyItems,
    createSupplyItem,
    updateSupplyItem,
    deleteSupplyItem,
    bulkUpsertSupplyItems,
    issueSupplyItem,
    cancelPendingRequest,
    getAllPendingRequests,
    issueSupplyItemToMember,
    getAllUsers,
    normalizeSizeKey
} from '/js/firebase-db.js';

const CAP_FALLBACK_IMAGE = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Roundel_of_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg/250px-Roundel_of_United_States_%281941%29_%E2%80%93_Civil_Air_Patrol.svg.png';
const DEFAULT_CATEGORIES = ["ABU", "OCP", "Blues", "Insignia", "Outerwear", "Headwear", "Boots", "Equipment", "General"];

let activeDirectIssueItemId = null;

document.addEventListener('DOMContentLoaded', () => {
    setupAdminFilters();
    setupImageUploadListeners();
    setupInlineCategoryEditor();
    setupDirectIssueForm();
    setupSizeManagerEvents();

    initAuth(async (user) => {
        AppState.currentUser = user;
        await refreshSupplyData();
    });
});

/* --- DATA NORMALIZATION & VALIDATION --- */
function formatLocationCode(input) {
    if (!input) return "";
    const cleaned = String(input).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z]{2}\d{2}$/.test(cleaned)) {
        return `${cleaned.slice(0, 2)}-${cleaned.slice(2)}`;
    }
    return input.toUpperCase().trim();
}

function isValidLocationCode(code) {
    return /^[A-Z]{2}-\d{2}$/.test(code);
}

function formatSizeDisplay(sizeKey) {
    return sizeKey === "OS" ? "One Size" : sizeKey;
}

/* --- STATE SYNCHRONIZATION --- */
async function refreshSupplyData() {
    try {
        const [supply, pendingRequests] = await Promise.all([
            getSupplyItems().catch(() => []),
            getAllPendingRequests().catch(() => [])
        ]);

        AppState.supply = supply || [];
        AppState.pendingRequests = pendingRequests || [];

        renderPendingOrdersQueue();
        renderAdminTable();
        renderCategoryCheckboxes(getSelectedCategoriesFromForm());
    } catch (err) {
        console.error("Error refreshing supply data:", err);
    }
}

/* --- DYNAMIC SIZE MANAGER UI LOGIC --- */
function renderSizeFormRows(stockMap = { "OS": 0 }, mergeWithExisting = false) {
    const container = document.getElementById('size-rows-container');
    if (!container) return;

    let targetStockMap = { ...stockMap };

    if (mergeWithExisting) {
        const currentMap = getStockMapFromFormRows();
        if (currentMap["OS"] === 0 && Object.keys(stockMap).length > 0 && !stockMap["OS"]) {
            delete currentMap["OS"];
        }
        const mergedKeys = new Set([...Object.keys(currentMap), ...Object.keys(stockMap)]);
        targetStockMap = {};

        mergedKeys.forEach(sz => {
            targetStockMap[sz] = currentMap[sz] !== undefined ? currentMap[sz] : (stockMap[sz] || 0);
        });
    }

    const entries = Object.entries(targetStockMap);
    if (entries.length === 0) entries.push(["OS", 0]);

    container.innerHTML = entries.map(([size, qty]) => `
        <div class="size-input-row">
            <div style="flex:1;">
                <input type="text" value="${formatSizeDisplay(size)}" class="form-input size-label-input font-mono" style="text-transform:uppercase; font-weight:700;" placeholder="Size (e.g. S, M, L, OS)">
            </div>
            <div style="width:4.5rem;">
                <input type="number" min="0" value="${qty}" class="form-input size-qty-input" style="text-align:center; font-weight:700;" title="Quantity">
            </div>
            <button type="button" data-action="remove-size-row" class="drawer-item__remove" title="Remove Size">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');
}

function getStockMapFromFormRows() {
    const rows = document.querySelectorAll('.size-input-row');
    const stockMap = {};

    rows.forEach(row => {
        const sizeInput = row.querySelector('.size-label-input');
        const qtyInput = row.querySelector('.size-qty-input');
        const size = normalizeSizeKey(sizeInput?.value || "OS");
        const qty = parseInt(qtyInput?.value, 10);

        if (size) {
            stockMap[size] = (stockMap[size] || 0) + (!isNaN(qty) && qty >= 0 ? qty : 0);
        }
    });

    return Object.keys(stockMap).length > 0 ? stockMap : { "OS": 0 };
}

function setupSizeManagerEvents() {
    const sizeContainer = document.getElementById('size-rows-container');
    if (sizeContainer) {
        sizeContainer.addEventListener('click', (e) => {
            const removeBtn = e.target.closest('[data-action="remove-size-row"]');
            if (removeBtn) {
                const row = removeBtn.closest('.size-input-row');
                if (document.querySelectorAll('.size-input-row').length > 1) {
                    row.remove();
                } else {
                    showToast("An item must have at least one size entry.");
                }
            }
        });
    }

    document.getElementById('btn-add-size-row')?.addEventListener('click', () => {
        const currentStock = getStockMapFromFormRows();
        currentStock[`SZ_${Object.keys(currentStock).length + 1}`] = 0;
        renderSizeFormRows(currentStock);
    });

    document.getElementById('preset-s-m-l')?.addEventListener('click', () => {
        renderSizeFormRows({ "X-SMALL": 0, "SMALL": 0, "MEDIUM": 0, "LARGE": 0, "XL": 0 }, true);
    });

    document.getElementById('preset-hats')?.addEventListener('click', () => {
        const hatMap = {
            "6": 0, "6 3/8": 0, "6 1/2": 0, "6 5/8": 0, "6 3/4": 0,
            "6 7/8": 0, "7": 0, "7 1/8": 0, "7 1/4": 0, "7 3/8": 0,
            "7 1/2": 0, "7 5/8": 0, "7 3/4": 0, "7 7/8": 0, "8": 0
        };
        renderSizeFormRows(hatMap, true);
    });

    document.getElementById('preset-ocp')?.addEventListener('click', () => {
        const ocpMap = {
            "EXTRA SMALL - REGULAR": 0, "SMALL - REGULAR": 0, "SMALL - SHORT": 0, "SMALL - LONG": 0,
            "MEDIUM - REGULAR": 0, "MEDIUM - SHORT": 0, "MEDIUM - LONG": 0,
            "LARGE - REGULAR": 0, "LARGE - SHORT": 0, "LARGE - LONG": 0,
            "EXTRA LARGE - REGULAR": 0, "EXTRA LARGE - LONG": 0
        };
        renderSizeFormRows(ocpMap, true);
    });

    document.getElementById('preset-female')?.addEventListener('click', () => {
        const femaleMap = {
            "2R": 0, "4R": 0, "6R": 0, "8R": 0,
            "10R": 0, "12R": 0, "14R": 0, "16R": 0, "18R": 0
        };
        renderSizeFormRows(femaleMap, true);
    });

    document.getElementById('preset-dress-shirts')?.addEventListener('click', () => {
        const shirtMap = {
            "14.5 / 32-33": 0, "15 / 32-33": 0, "15.5 / 32-33": 0, "15.5 / 34-35": 0,
            "16 / 32-33": 0, "16 / 34-35": 0, "16.5 / 34-35": 0, "17 / 34-35": 0
        };
        renderSizeFormRows(shirtMap, true);
    });
}

/* --- CATEGORY MULTI-SELECT & INLINE EDITOR LOGIC --- */
function getAllAvailableCategories() {
    const existingCategories = new Set(DEFAULT_CATEGORIES);

    (AppState.supply || []).forEach(item => {
        const cats = Array.isArray(item.categories) ? item.categories : [item.categories || item.category].filter(Boolean);
        cats.forEach(c => existingCategories.add(c));
    });

    return Array.from(existingCategories);
}

function renderCategoryCheckboxes(selectedCategories = []) {
    const container = document.getElementById('category-checkboxes-container');
    if (!container) return;

    const allCategories = getAllAvailableCategories();
    const selectedArray = Array.isArray(selectedCategories)
        ? selectedCategories
        : String(selectedCategories || '').split(',').map(s => s.trim()).filter(Boolean);

    container.innerHTML = allCategories.map(cat => {
        const isChecked = selectedArray.includes(cat);
        return `
            <label class="pill-toggle">
                <input type="checkbox" name="form-category-checkbox" value="${cat}" ${isChecked ? 'checked' : ''}>
                <span>${cat}</span>
            </label>
        `;
    }).join('');
}

function getSelectedCategoriesFromForm() {
    const checkboxes = document.querySelectorAll('input[name="form-category-checkbox"]:checked');
    return Array.from(checkboxes).map(cb => cb.value);
}

function setupInlineCategoryEditor() {
    const btnToggle = document.getElementById('btn-toggle-cat-edit');
    const labelToggle = document.getElementById('label-cat-edit-toggle');
    const checkboxContainer = document.getElementById('category-checkboxes-container');
    const inlineEditor = document.getElementById('category-inline-editor');

    if (!btnToggle) return;

    btnToggle.addEventListener('click', () => {
        const isEditing = !inlineEditor?.classList.contains('is-hidden');

        if (isEditing) {
            inlineEditor?.classList.add('is-hidden');
            checkboxContainer?.classList.remove('is-hidden');
            if (labelToggle) labelToggle.textContent = 'Edit Names';
        } else {
            renderInlineCategoryRows();
            checkboxContainer?.classList.add('is-hidden');
            inlineEditor?.classList.remove('is-hidden');
            if (labelToggle) labelToggle.textContent = 'Done Editing';
        }
    });
}

function renderInlineCategoryRows() {
    const container = document.getElementById('category-inline-editor');
    if (!container) return;

    const allCategories = getAllAvailableCategories();

    container.innerHTML = allCategories.map(cat => `
        <div class="inline-cat-row">
            <input type="text" data-original="${cat}" value="${cat}" class="form-input inline-cat-input">
            <button type="button" data-action="save-inline-rename" data-original="${cat}" class="btn btn--indigo">
                Save
            </button>
            <button type="button" data-action="delete-inline-cat" data-original="${cat}" class="drawer-item__remove" title="Delete">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');

    container.querySelectorAll('[data-action="save-inline-rename"]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const oldName = btn.dataset.original;
            const row = btn.closest('.inline-cat-row');
            const newName = row?.querySelector('.inline-cat-input')?.value.trim();

            if (!newName || newName === oldName) return;
            await renameCategoryGlobally(oldName, newName);
        });
    });

    container.querySelectorAll('[data-action="delete-inline-cat"]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const catName = btn.dataset.original;
            if (confirm(`Remove "${catName}" from all items?`)) {
                await deleteCategoryGlobally(catName);
            }
        });
    });
}

async function renameCategoryGlobally(oldName, newName) {
    let count = 0;

    for (const item of AppState.supply || []) {
        const cats = Array.isArray(item.categories) ? item.categories : [item.categories || item.category].filter(Boolean);

        if (cats.includes(oldName)) {
            const updated = Array.from(new Set(cats.map(c => c === oldName ? newName : c)));
            try {
                await updateSupplyItem(item.id, { categories: updated });
                count++;
            } catch (err) {
                console.error(`Failed updating category for item ${item.id}:`, err);
            }
        }
    }

    await refreshSupplyData();
    renderInlineCategoryRows();
    showToast(`Renamed "${oldName}" to "${newName}" across ${count} items!`);
}

async function deleteCategoryGlobally(catName) {
    let count = 0;

    for (const item of AppState.supply || []) {
        const cats = Array.isArray(item.categories) ? item.categories : [item.categories || item.category].filter(Boolean);

        if (cats.includes(catName)) {
            const updated = cats.filter(c => c !== catName);
            try {
                await updateSupplyItem(item.id, { categories: updated.length > 0 ? updated : ["General"] });
                count++;
            } catch (err) {
                console.error(`Failed removing category for item ${item.id}:`, err);
            }
        }
    }

    await refreshSupplyData();
    renderInlineCategoryRows();
    showToast(`Removed "${catName}" from ${count} items.`);
}

/* --- FILTER & EVENT DELEGATION SETUP --- */
function setupAdminFilters() {
    const adminSearch = document.getElementById('admin-table-search');
    const adminStatus = document.getElementById('admin-status-filter');
    const btnAddItem = document.getElementById('btn-add-item-slot');

    if (adminSearch) adminSearch.addEventListener('input', renderAdminTable);
    if (adminStatus) adminStatus.addEventListener('change', renderAdminTable);
    if (btnAddItem) btnAddItem.addEventListener('click', () => openItemModal());

    const tagInput = document.getElementById('form-location-code');
    if (tagInput) {
        tagInput.addEventListener('blur', () => {
            tagInput.value = formatLocationCode(tagInput.value);
        });
    }

    const btnAddCat = document.getElementById('btn-add-new-category');
    if (btnAddCat) {
        btnAddCat.addEventListener('click', () => {
            const input = document.getElementById('input-new-category');
            const newCatName = input?.value.trim();
            if (!newCatName) return;

            const currentSelected = getSelectedCategoriesFromForm();
            if (!currentSelected.includes(newCatName)) {
                currentSelected.push(newCatName);
            }

            renderCategoryCheckboxes(currentSelected);
            if (input) input.value = '';
            showToast(`Added category: ${newCatName}`);
        });
    }

    const itemForm = document.getElementById('item-form');
    if (itemForm) {
        itemForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await handleItemFormSubmit();
        });
    }

    document.getElementById('btn-delete-item-modal')?.addEventListener('click', async () => {
        const docId = document.getElementById('form-doc-id').value;
        const title = document.getElementById('form-title').value || 'this item';
        if (!docId) return;

        if (!confirm(`Permanently delete "${title}" from inventory? This cannot be undone.`)) return;

        try {
            await deleteSupplyItem(docId);
            await refreshSupplyData();
            closeItemModal();
            showToast(`Deleted "${title}" from inventory.`);
        } catch (err) {
            if (window.showAlert) window.showAlert("Delete Failed", err.message, "error");
        }
    });

    document.getElementById('btn-close-item-modal')?.addEventListener('click', closeItemModal);
    document.getElementById('btn-cancel-item-modal')?.addEventListener('click', closeItemModal);

    document.getElementById('admin-table-body')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('[data-action="edit-item"]');
        const adjustStockBtn = e.target.closest('[data-action="adjust-stock"]');
        const toggleVisBtn = e.target.closest('[data-action="toggle-visibility"]');
        const directIssueBtn = e.target.closest('[data-action="direct-issue-item"]');

        if (directIssueBtn) {
            openDirectIssueModal(directIssueBtn.dataset.docId);
        } else if (editBtn) {
            openItemModal(editBtn.dataset.docId);
        } else if (adjustStockBtn) {
            const docId = adjustStockBtn.dataset.docId;
            const sizeKey = normalizeSizeKey(adjustStockBtn.dataset.sizeKey || "OS");
            const delta = parseInt(adjustStockBtn.dataset.delta, 10) || 0;
            await quickAdjustItemStock(docId, sizeKey, delta);
        } else if (toggleVisBtn) {
            const docId = toggleVisBtn.dataset.docId;
            const isCurrentlyHidden = toggleVisBtn.dataset.currentHidden === 'true';
            try {
                await updateSupplyItem(docId, { hideFromCatalog: !isCurrentlyHidden });
                await refreshSupplyData();
                showToast(isCurrentlyHidden ? "Item is now available in the catalog." : "Item hidden from catalog.");
            } catch (err) {
                console.error("Failed to toggle visibility:", err);
                if (window.showAlert) window.showAlert("Visibility Toggle Failed", err.message, "error");
            }
        }
    });

    document.getElementById('pending-orders-table-body')?.addEventListener('click', async (e) => {
        const confirmBtn = e.target.closest('[data-action="confirm-issue"]');
        const deleteBtn = e.target.closest('[data-action="delete-request"]');

        if (confirmBtn) {
            const issueRecordId = confirmBtn.dataset.issueId;
            try {
                await issueSupplyItem(issueRecordId);
                await refreshSupplyData();
                showToast("Item marked as ISSUED and linked to member!");
            } catch (err) {
                if (window.showAlert) window.showAlert("Failed to issue item", err.message, "error");
            }
        } else if (deleteBtn) {
            const issueRecordId = deleteBtn.dataset.issueId;
            if (confirm("Are you sure you want to cancel this request and return the item to stock?")) {
                try {
                    await cancelPendingRequest(issueRecordId);
                    await refreshSupplyData();
                    showToast("Order request canceled and stock returned.");
                } catch (err) {
                    console.error("Failed to cancel request:", err);
                    if (window.showAlert) window.showAlert("Failed to delete request", err.message, "error");
                }
            }
        }
    });

    /* --- BULK SPREADSHEET, CSV, SAFETY LOCK & IMPORT --- */
    const bulkModal = document.getElementById('bulk-import-modal');
    const textarea = document.getElementById('bulk-import-textarea');
    const sheetContainer = document.getElementById('bulk-sheet-container');
    const sheetTbody = document.getElementById('bulk-sheet-tbody');
    const tabSheet = document.getElementById('tab-bulk-sheet');
    const tabJson = document.getElementById('tab-bulk-json');
    const btnAddSheetRow = document.getElementById('btn-add-bulk-sheet-row');
    const btnExportCsv = document.getElementById('btn-export-bulk-csv');
    const inputImportCsv = document.getElementById('input-import-bulk-csv');
    const lblImportCsv = document.getElementById('lbl-import-bulk-csv');

    const btnOpenBulk = document.getElementById('btn-open-bulk-import');
    const btnExportBulk = document.getElementById('btn-export-bulk-array');
    const btnUnlockBulk = document.getElementById('btn-unlock-bulk-editor');
    const lockStatusBadge = document.getElementById('bulk-lock-status');
    const btnCloseBulk = document.getElementById('btn-close-bulk-modal');
    const btnCancelBulk = document.getElementById('btn-cancel-bulk-modal');
    const btnRunBulk = document.getElementById('btn-run-bulk-import');

    let bulkEditorLocked = true;

    const formatStockToCell = (stockObj) => {
        if (!stockObj || typeof stockObj !== 'object') return 'OS: 0';
        return Object.entries(stockObj)
            .map(([sz, qty]) => `${sz}: ${qty}`)
            .join(', ');
    };

    const parseCellToStock = (cellText) => {
        const clean = String(cellText || '').trim();
        if (!clean) return { "OS": 0 };
        if (/^\d+$/.test(clean)) return { "OS": parseInt(clean, 10) };

        const map = {};
        clean.split(',').forEach(part => {
            const [rawSize, rawQty] = part.split(':');
            if (rawSize && rawSize.trim()) {
                const key = normalizeSizeKey(rawSize.trim());
                const qty = parseInt((rawQty || '0').trim(), 10);
                map[key] = !isNaN(qty) && qty >= 0 ? qty : 0;
            }
        });
        return Object.keys(map).length > 0 ? map : { "OS": 0 };
    };

    const getSortedSupplyItems = () => {
        return [...(AppState.supply || [])].sort((a, b) => {
            const catA = Array.isArray(a.categories) ? (a.categories[0] || 'General') : (a.category || 'General');
            const catB = Array.isArray(b.categories) ? (b.categories[0] || 'General') : (b.category || 'General');
            const catCmp = catA.localeCompare(catB);
            return catCmp !== 0 ? catCmp : (a.title || '').localeCompare(b.title || '');
        }).map(item => {
            const stockMap = item.stock || { "OS": 0 };
            const sizes = Object.keys(stockMap);
            return {
                id: item.id || item.docId || "",
                locationCode: item.locationCode || "",
                location: item.location || "Main Supply Closet",
                title: item.title || "",
                categories: Array.isArray(item.categories) && item.categories.length > 0
                    ? item.categories
                    : [item.category || "General"],
                price: parseFloat(item.price) || 0,
                status: item.status || "IN",
                sizes,
                isOneSize: sizes.length === 1 && sizes[0] === "OS",
                stock: stockMap,
                hideFromCatalog: Boolean(item.hideFromCatalog),
                image: item.image || "",
                vanguardUrl: item.vanguardUrl || ""
            };
        });
    };

    const createSheetRowHtml = (item, disabledAttr) => {
        const cats = Array.isArray(item.categories)
            ? item.categories
            : (Array.isArray(item.cat) ? item.cat : [item.cat || item.category || 'General']);

        return `
            <tr data-id="${item.id || ''}" data-status="${item.status || 'IN'}">
                <td><input type="text" data-col="locationCode" value="${item.locationCode || ''}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="AA-01"></td>
                <td><input type="text" data-col="location" value="${(item.location || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Rack A"></td>
                <td><input type="text" data-col="title" value="${(item.title || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="Item Title"></td>
                <td><input type="text" data-col="categories" value="${cats.join(', ').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input" placeholder="ABU, Gear"></td>
                <td><input type="number" step="0.01" data-col="price" value="${parseFloat(item.price) || 0}" ${disabledAttr} class="form-input size-qty-input font-mono"></td>
                <td><input type="text" data-col="stock" value="${formatStockToCell(item.stock)}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="38R: 2, 40R: 4"></td>
                <td><input type="text" data-col="image" value="${(item.image || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="/assets/... or https://..."></td>
                <td><input type="url" data-col="vanguardUrl" value="${(item.vanguardUrl || '').replace(/"/g, '&quot;')}" ${disabledAttr} class="form-input size-label-input font-mono" placeholder="https://vanguardmil.com/..."></td>
                <td style="text-align:center;"><input type="checkbox" data-col="hideFromCatalog" ${item.hideFromCatalog ? 'checked' : ''} ${disabledAttr}></td>
                <td>
                    <button type="button" data-action="delete-sheet-row" ${disabledAttr} class="drawer-item__remove" title="Remove row">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </td>
            </tr>
        `;
    };

    const renderBulkSheet = (items) => {
        if (!sheetTbody) return;
        const disabledAttr = bulkEditorLocked ? 'disabled' : '';
        sheetTbody.innerHTML = items.map(item => createSheetRowHtml(item, disabledAttr)).join('');
    };

    const readItemsFromSheet = () => {
        if (!sheetTbody) return [];
        return Array.from(sheetTbody.querySelectorAll('tr')).map(tr => {
            const stock = parseCellToStock(tr.querySelector('[data-col="stock"]')?.value);
            const sizes = Object.keys(stock);
            const categories = (tr.querySelector('[data-col="categories"]')?.value || "General")
                .split(',').map(s => s.trim()).filter(Boolean);

            return {
                id: tr.dataset.id || "",
                locationCode: tr.querySelector('[data-col="locationCode"]')?.value.trim() || "",
                location: tr.querySelector('[data-col="location"]')?.value.trim() || "Main Supply Closet",
                title: tr.querySelector('[data-col="title"]')?.value.trim() || "Untitled Item",
                categories: categories.length > 0 ? categories : ["General"],
                price: parseFloat(tr.querySelector('[data-col="price"]')?.value) || 0,
                status: tr.dataset.status || "IN",
                sizes,
                isOneSize: sizes.length === 1 && sizes[0] === "OS",
                stock,
                hideFromCatalog: Boolean(tr.querySelector('[data-col="hideFromCatalog"]')?.checked),
                image: tr.querySelector('[data-col="image"]')?.value.trim() || "",
                vanguardUrl: tr.querySelector('[data-col="vanguardUrl"]')?.value.trim() || ""
            };
        });
    };

    const setBulkEditorLocked = (locked) => {
        bulkEditorLocked = locked;
        if (textarea) textarea.disabled = locked;
        if (btnRunBulk) btnRunBulk.disabled = locked;
        if (btnAddSheetRow) btnAddSheetRow.disabled = locked;
        if (inputImportCsv) inputImportCsv.disabled = locked;

        if (lblImportCsv) {
            lblImportCsv.style.opacity = locked ? '0.45' : '1';
            lblImportCsv.style.pointerEvents = locked ? 'none' : 'auto';
            lblImportCsv.style.cursor = locked ? 'not-allowed' : 'pointer';
        }

        sheetTbody?.querySelectorAll('input, button').forEach(el => {
            el.disabled = locked;
        });

        if (lockStatusBadge) {
            lockStatusBadge.className = locked ? 'badge badge--low' : 'badge badge--in';
            lockStatusBadge.innerHTML = locked
                ? `<i class="fa-solid fa-lock"></i> Editor Locked`
                : `<i class="fa-solid fa-lock-open"></i> Editor Unlocked`;
        }

        if (btnUnlockBulk) {
            btnUnlockBulk.classList.toggle('is-hidden', !locked);
        }
    };

    // Tab switching (Spreadsheet <-> Raw JSON)
    tabSheet?.addEventListener('click', () => {
        try {
            if (textarea?.value.trim()) {
                const parsed = JSON.parse(textarea.value);
                if (Array.isArray(parsed)) renderBulkSheet(parsed);
            }
        } catch { /* keep existing sheet if JSON had syntax error */ }

        tabSheet.classList.add('is-active');
        tabJson?.classList.remove('is-active');
        sheetContainer?.classList.remove('is-hidden');
        textarea?.classList.add('is-hidden');
    });

    tabJson?.addEventListener('click', () => {
        if (textarea) {
            textarea.value = JSON.stringify(readItemsFromSheet(), null, 4);
        }
        tabJson.classList.add('is-active');
        tabSheet?.classList.remove('is-active');
        textarea?.classList.remove('is-hidden');
        sheetContainer?.classList.add('is-hidden');
    });

    btnAddSheetRow?.addEventListener('click', () => {
        if (bulkEditorLocked || !sheetTbody) return;
        sheetTbody.insertAdjacentHTML('beforeend', createSheetRowHtml({
            id: "", locationCode: "", location: "Main Supply Closet",
            title: "", cat: ["General"], price: 0, stock: { "OS": 1 }, hideFromCatalog: false
        }, ''));
        sheetTbody.lastElementChild?.querySelector('[data-col="locationCode"]')?.focus();
    });

    sheetTbody?.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-action="delete-sheet-row"]');
        if (delBtn && !bulkEditorLocked) {
            delBtn.closest('tr')?.remove();
        }
    });

    // Download Excel (.csv)
    btnExportCsv?.addEventListener('click', () => {
        const items = sheetContainer?.classList.contains('is-hidden')
            ? JSON.parse(textarea?.value || '[]')
            : readItemsFromSheet();

        const esc = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
        const header = ['id', 'locationCode', 'location', 'title', 'categories', 'price', 'status', 'stock', 'image', 'vanguardUrl', 'hideFromCatalog'];
        const rows = items.map(i => {
            const cats = Array.isArray(i.categories) ? i.categories : (Array.isArray(i.cat) ? i.cat : [i.cat || 'General']);
            return [
                esc(i.id),
                esc(i.locationCode),
                esc(i.location),
                esc(i.title),
                esc(cats.join(', ')),
                esc(i.price),
                esc(i.status || 'IN'),
                esc(formatStockToCell(i.stock)),
                esc(i.image || ''),
                esc(i.vanguardUrl || ''),
                esc(i.hideFromCatalog ? 'TRUE' : 'FALSE')
            ].join(',');
        });

        const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `equipshare-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        showToast("Downloaded full Excel (.csv) spreadsheet!");
    });

    // Upload edited .csv from Excel / Google Sheets
    inputImportCsv?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (ev) => {
            const text = String(ev.target?.result || '');
            const lines = text.split(/\r?\n/).filter(l => l.trim());
            if (lines.length < 2) return;

            const parseCsvLine = (line) => {
                const cols = [];
                let cur = '', inQuotes = false;
                for (let i = 0; i < line.length; i++) {
                    const ch = line[i];
                    if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
                    else if (ch === '"') { inQuotes = !inQuotes; }
                    else if (ch === ',' && !inQuotes) { cols.push(cur); cur = ''; }
                    else { cur += ch; }
                }
                cols.push(cur);
                return cols;
            };

            const parsedItems = lines.slice(1).map(line => {
                const [id, locationCode, location, title, cats, price, status, stock, image, vanguardUrl, hide] = parseCsvLine(line);
                const stockMap = parseCellToStock(stock);
                const sizes = Object.keys(stockMap);
                return {
                    id: (id || '').trim(),
                    locationCode: (locationCode || '').trim(),
                    location: (location || 'Main Supply Closet').trim(),
                    title: (title || 'Untitled Item').trim(),
                    categories: (cats || 'General').split(',').map(s => s.trim()).filter(Boolean),
                    price: parseFloat(price) || 0,
                    status: (status || 'IN').trim().toUpperCase(),
                    sizes,
                    isOneSize: sizes.length === 1 && sizes[0] === 'OS',
                    stock: stockMap,
                    image: (image || '').trim(),
                    vanguardUrl: (vanguardUrl || '').trim(),
                    hideFromCatalog: String(hide || '').trim().toUpperCase() === 'TRUE'
                };
            });

            renderBulkSheet(parsedItems);
            if (textarea) textarea.value = JSON.stringify(parsedItems, null, 4);
            showToast(`Loaded ${parsedItems.length} rows with links & images from CSV!`);
            inputImportCsv.value = '';
        };
        reader.readAsText(file);
    });

    btnUnlockBulk?.addEventListener('click', () => {
        setBulkEditorLocked(false);
        showToast("Bulk editor unlocked. Proceed carefully.");
    });

    btnOpenBulk?.addEventListener('click', () => {
        const initialItems = getSortedSupplyItems();
        renderBulkSheet(initialItems);
        if (textarea) textarea.value = JSON.stringify(initialItems, null, 4);

        // Always open on Spreadsheet View & Locked
        tabSheet?.classList.add('is-active');
        tabJson?.classList.remove('is-active');
        sheetContainer?.classList.remove('is-hidden');
        textarea?.classList.add('is-hidden');
        setBulkEditorLocked(true);

        bulkModal?.classList.remove('is-hidden');
    });

    btnExportBulk?.addEventListener('click', async () => {
        const items = sheetContainer?.classList.contains('is-hidden')
            ? JSON.parse(textarea?.value || '[]')
            : readItemsFromSheet();
        const code = JSON.stringify(items, null, 4);
        if (textarea) textarea.value = code;
        try {
            await navigator.clipboard.writeText(code);
            showToast("Copied current inventory JSON to clipboard!");
        } catch {
            showToast("Updated JSON view.");
        }
    });

    btnCloseBulk?.addEventListener('click', () => bulkModal?.classList.add('is-hidden'));
    btnCancelBulk?.addEventListener('click', () => bulkModal?.classList.add('is-hidden'));

    btnRunBulk?.addEventListener('click', async () => {
        if (bulkEditorLocked) return;

        try {
            let itemsArray;
            if (!sheetContainer?.classList.contains('is-hidden')) {
                itemsArray = readItemsFromSheet();
            } else {
                const rawCode = textarea?.value || '';
                const cleanedCode = rawCode.trim()
                    .replace(/^(export\s+)?(const|let|var)\s+[a-zA-Z0-9_$]+\s*=\s*/, '')
                    .replace(/;$/, '');
                itemsArray = Function(`"use strict"; return (${cleanedCode});`)();
            }

            if (!Array.isArray(itemsArray) || itemsArray.length === 0) {
                throw new Error("Inventory list cannot be empty.");
            }

            btnRunBulk.disabled = true;
            btnRunBulk.textContent = "Saving...";

            await processBulkInventoryImport(itemsArray);

            bulkModal?.classList.add('is-hidden');
            setBulkEditorLocked(true);
            await refreshSupplyData(true);
        } catch (err) {
            console.error("Bulk import failed:", err);
            if (window.showAlert) window.showAlert("Save Failed", err.message, "error");
            btnRunBulk.disabled = false;
        } finally {
            btnRunBulk.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Save All Changes`;
        }
    });
}

/* --- DIRECT ISSUE MODAL CONTROLLERS --- */
export async function openDirectIssueModal(itemId) {
    if (!itemId || itemId === 'undefined') {
        if (window.showAlert) window.showAlert("Issue Error", "Could not locate the document ID for this item.", "error");
        return;
    }

    activeDirectIssueItemId = itemId;
    const modal = document.getElementById('direct-issue-modal');
    const memberSelect = document.getElementById('direct-issue-member-select');
    const sizeSelect = document.getElementById('direct-issue-size-select');
    const titleEl = document.getElementById('direct-issue-item-title');

    const item = (AppState.supply || []).find(i => (i.id || i.docId) === itemId);
    if (!item || !modal) return;

    if (titleEl) {
        titleEl.textContent = `${item.title || 'Untitled Item'} (${item.locationCode || 'N/A'})`;
    }

    const stockMap = item.stock || { "OS": 0 };
    if (sizeSelect) {
        sizeSelect.innerHTML = Object.entries(stockMap)
            .map(([size, qty]) => `<option value="${size}" ${qty <= 0 ? 'disabled' : ''}>${formatSizeDisplay(size)} (${qty} available)</option>`)
            .join('');
    }

    try {
        const users = await getAllUsers();
        if (memberSelect) {
            if (!users || users.length === 0) {
                memberSelect.innerHTML = `<option value="">No members found</option>`;
            } else {
                memberSelect.innerHTML = `<option value="">-- Select Member --</option>` +
                    users.map(u => {
                        const displayName = u.fullName || u.email || 'Unnamed Member';
                        const uId = u.uid || u.id;
                        return `<option value="${uId}" data-name="${displayName}" data-email="${u.email || ''}">${displayName}</option>`;
                    }).join('');
            }
        }
    } catch (err) {
        console.error("Failed to fetch member directory:", err);
        if (memberSelect) {
            memberSelect.innerHTML = `<option value="">Error loading members</option>`;
        }
    }

    modal.classList.remove('is-hidden');
}

function setupDirectIssueForm() {
    const modal = document.getElementById('direct-issue-modal');

    document.getElementById('btn-close-direct-issue-modal')?.addEventListener('click', closeItemModal);
    document.getElementById('btn-cancel-direct-issue-modal')?.addEventListener('click', closeItemModal);

    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeItemModal();
        });
    }

    const directIssueForm = document.getElementById('direct-issue-form');
    if (directIssueForm) {
        directIssueForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!activeDirectIssueItemId) return;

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

                await issueSupplyItemToMember(activeDirectIssueItemId, memberData, sizeSelect.value);
                closeItemModal();
                await refreshSupplyData();
                showToast(`Successfully issued gear to ${memberData.fullName}!`);
            } catch (err) {
                console.error("Direct issue error:", err);
                if (window.showAlert) window.showAlert("Issue Failed", err.message, "error");
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Confirm &amp; Issue Gear`;
                }
            }
        });
    }
}

/* --- IMAGE UPLOADER LOGIC --- */
function setupImageUploadListeners() {
    const fileInput = document.getElementById('form-image-file');
    const imgPreview = document.getElementById('modal-image-preview');
    const pathInput = document.getElementById('form-image-path');

    if (fileInput) {
        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (event) => {
                    const base64Data = event.target.result;
                    if (pathInput) pathInput.value = base64Data;
                    if (imgPreview) {
                        imgPreview.src = base64Data;
                        imgPreview.classList.remove('is-hidden');
                    }
                };
                reader.readAsDataURL(file);
            }
        });
    }

    if (pathInput) {
        pathInput.addEventListener('input', () => {
            if (imgPreview) {
                if (pathInput.value) {
                    imgPreview.src = pathInput.value;
                    imgPreview.classList.remove('is-hidden');
                } else {
                    imgPreview.classList.add('is-hidden');
                }
            }
        });
    }
}

/* --- PENDING MEMBER ORDERS QUEUE (FROM `issues` COLLECTION) --- */
function renderPendingOrdersQueue() {
    const container = document.getElementById('pending-orders-table-body');
    if (!container) return;

    const pending = AppState.pendingRequests || [];

    if (pending.length === 0) {
        container.innerHTML = `<tr><td colspan="5" class="table-empty-cell">No pending requests. All orders handed out!</td></tr>`;
        return;
    }

    container.innerHTML = pending.map(req => {
        return `
            <tr>
                <td class="font-mono"><strong>${req.locationCode || 'N/A'}</strong></td>
                <td><strong>${req.title || 'Untitled Item'}</strong></td>
                <td>
                    <div><strong>${req.issuedToName || 'Member'}</strong></div>
                    <div style="font-size:0.6875rem; color:var(--text-subtle);">${req.issuedToEmail || ''}</div>
                </td>
                <td class="font-mono">${formatSizeDisplay(req.size || 'OS')}</td>
                <td style="text-align:right;">
                    <div class="table-actions">
                        <button type="button" data-action="confirm-issue" data-issue-id="${req.id}" class="btn btn--primary">
                            <i class="fa-solid fa-hand-holding"></i> Hand Out
                        </button>
                        <button type="button" data-action="delete-request" data-issue-id="${req.id}" class="btn btn--danger" title="Cancel/Delete Request">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

/* --- INLINE QUICK STOCK ADJUSTMENT --- */
async function quickAdjustItemStock(itemId, sizeKey, delta) {
    const item = (AppState.supply || []).find(i => (i.id || i.docId) === itemId);
    if (!item) return;

    const stockMap = { ...(item.stock || { "OS": 0 }) };
    const currentQty = parseInt(stockMap[sizeKey] || 0, 10);
    const newQty = Math.max(0, currentQty + delta);

    stockMap[sizeKey] = newQty;

    try {
        await updateSupplyItem(itemId, { stock: stockMap });
        await refreshSupplyData();
        showToast(`Updated ${item.title} (${formatSizeDisplay(sizeKey)}: ${newQty})`);
    } catch (err) {
        console.error("Stock adjustment failed:", err);
        if (window.showAlert) window.showAlert("Could not update stock", err.message, "error");
    }
}

/* --- MAIN SUPPLY TABLE RENDERING --- */
function renderAdminTable() {
    const bodyContainer = document.getElementById('admin-table-body');
    if (!bodyContainer) return;

    const searchTerm = (document.getElementById('admin-table-search')?.value || '').toLowerCase();
    const statusFilter = document.getElementById('admin-status-filter')?.value || 'ALL';

    const filtered = (AppState.supply || []).filter(item => {
        const catsText = Array.isArray(item.categories) ? item.categories.join(' ').toLowerCase() : '';
        const matchSearch = String(item.title || '').toLowerCase().includes(searchTerm) ||
                            String(item.locationCode || '').toLowerCase().includes(searchTerm) ||
                            catsText.includes(searchTerm) ||
                            String(item.lastIssuedToName || '').toLowerCase().includes(searchTerm);
        const matchStatus = statusFilter === 'ALL' || item.status === statusFilter;
        return matchSearch && matchStatus;
    });

    if (filtered.length === 0) {
        bodyContainer.innerHTML = `<tr><td colspan="7" class="table-empty-cell">No supply items found.</td></tr>`;
        return;
    }

    bodyContainer.innerHTML = filtered.map(item => {
        const itemId = item.id || item.docId;
        const stockMap = item.stock || { "OS": 0 };
        const totalQty = Object.values(stockMap).reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0);
        const thumbSrc = item.image && item.image.trim() !== "" ? item.image : CAP_FALLBACK_IMAGE;
        const isHidden = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        const priceVal = parseFloat(item.price) || 0;

        const inlineStockControls = Object.entries(stockMap).map(([sz, qty]) => `
            <div class="stock-chip font-mono">
                <span class="stock-chip__size">${formatSizeDisplay(sz)}:</span>
                <strong class="stock-chip__qty">${qty}</strong>
                <button type="button" data-action="adjust-stock" data-doc-id="${itemId}" data-size-key="${sz}" data-delta="-1" class="stock-chip__btn stock-chip__btn--dec" title="Decrease 1">-</button>
                <button type="button" data-action="adjust-stock" data-doc-id="${itemId}" data-size-key="${sz}" data-delta="1" class="stock-chip__btn stock-chip__btn--inc" title="Increase 1">+</button>
            </div>
        `).join('');

        let statusBadge = '';
        if (item.status === 'IN') {
            statusBadge = `<span class="badge badge--in">In</span>`;
        } else if (item.status === 'REQUESTED') {
            statusBadge = `<span class="badge badge--out">Requested</span>`;
        } else if (item.status === 'ISSUED') {
            statusBadge = `<span class="badge badge--issued">Issued</span>`;
        } else if (item.status === 'VANGUARD') {
            statusBadge = `<span class="badge badge--neutral">Vanguard</span>`;
        } else {
            statusBadge = `<span class="badge badge--low">Out</span>`;
        }

        const visibilityBadge = isHidden
            ? `<span class="badge badge--issued">Unavailable</span>`
            : `<span class="badge badge--neutral">Available</span>`;

        return `
            <tr style="${isHidden ? 'opacity:0.75;' : ''}">
                <td style="width:3rem;">
                    <img src="${thumbSrc}" onerror="this.onerror=null; this.src='${CAP_FALLBACK_IMAGE}';" alt="" class="supply-thumb">
                </td>
                <td class="font-mono"><strong>${item.locationCode || 'N/A'}</strong></td>
                <td style="color:var(--text-muted);">${item.location || 'Closet Slot'}</td>
                <td><strong>${item.title || 'Untitled Item'}</strong></td>
                <td style="min-width:11.5rem;">
                    <div class="stock-chips-wrap">${inlineStockControls}</div>
                    <div style="font-size:0.6875rem; color:var(--text-subtle); margin-top:0.2rem;">
                        Total: <strong style="color:var(--brand-primary);">${totalQty}</strong>
                    </div>
                </td>
                <td>
                    <div style="display:flex; flex-direction:column; align-items:flex-start; gap:0.25rem;">
                        <div style="display:flex; align-items:center; gap:0.4rem;">
                            ${statusBadge}
                            <span class="font-mono" style="font-weight:700;">$${priceVal.toFixed(2)}</span>
                        </div>
                        ${visibilityBadge}
                    </div>
                </td>
                <td style="text-align:right;">
                    <div class="table-actions">
                        ${item.vanguardUrl ? `
                            <a href="${item.vanguardUrl}" target="_blank" class="btn btn--neu table-action-icon" title="View Vanguard Product">
                                <i class="fa-solid fa-arrow-up-right-from-square"></i>
                            </a>
                        ` : ''}
                        <button type="button" data-action="toggle-visibility" data-doc-id="${itemId}" data-current-hidden="${isHidden}" title="${isHidden ? 'Hidden from catalog' : 'Visible in catalog'}" class="btn btn--neu table-action-icon">
                            <i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>
                        </button>
                        <button type="button" data-action="direct-issue-item" data-doc-id="${itemId}" class="btn btn--indigo">
                            <i class="fa-solid fa-hand-holding-hand"></i>
                        </button>
                        <button type="button" data-action="edit-item" data-doc-id="${itemId}" class="btn btn--neu">
                            <i class="fa-solid fa-pen-to-square"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

/* --- MODAL CONTROLS & PARSING --- */
export function openItemModal(targetDocId = null) {
    const modal = document.getElementById('item-modal');
    if (!modal) return;

    document.getElementById('category-inline-editor')?.classList.add('is-hidden');
    document.getElementById('category-checkboxes-container')?.classList.remove('is-hidden');
    const labelToggle = document.getElementById('label-cat-edit-toggle');
    if (labelToggle) labelToggle.textContent = 'Edit Names';

    const item = (AppState.supply || []).find(i => (i.id || i.docId) === targetDocId);
    const imgPreview = document.getElementById('modal-image-preview');
    const hideCheckbox = document.getElementById('form-hide-from-catalog');
    const deleteBtn = document.getElementById('btn-delete-item-modal');

    if (targetDocId && item) {
        document.getElementById('modal-title').textContent = 'Edit Item';
        document.getElementById('form-doc-id').value = item.id || item.docId;
        document.getElementById('form-location-code').value = item.locationCode || '';
        document.getElementById('form-location').value = item.location || '';
        document.getElementById('form-title').value = item.title || '';
        document.getElementById('form-price').value = item.price || '';

        renderCategoryCheckboxes(item.categories || [item.category].filter(Boolean));
        renderSizeFormRows(item.stock || { "OS": 0 });

        if (hideCheckbox) hideCheckbox.checked = item.hideFromCatalog === true || item.hideFromCatalog === 'true';
        deleteBtn?.classList.remove('is-hidden');

        const imageVal = item.image || '';
        document.getElementById('form-image-path').value = imageVal;
        if (imgPreview) {
            if (imageVal) {
                imgPreview.src = imageVal;
                imgPreview.classList.remove('is-hidden');
            } else {
                imgPreview.classList.add('is-hidden');
            }
        }

        document.getElementById('form-vanguard-url').value = item.vanguardUrl || '';
    } else {
        document.getElementById('modal-title').textContent = 'Add New Item';
        document.getElementById('form-doc-id').value = '';
        document.getElementById('item-form').reset();
        renderCategoryCheckboxes([]);
        renderSizeFormRows({ "OS": 1 });
        if (hideCheckbox) hideCheckbox.checked = false;
        deleteBtn?.classList.add('is-hidden');
        if (imgPreview) imgPreview.classList.add('is-hidden');
    }

    modal.classList.remove('is-hidden');
}

export function closeItemModal() {
    document.getElementById('item-modal')?.classList.add('is-hidden');
    document.getElementById('direct-issue-modal')?.classList.add('is-hidden');
}

async function handleItemFormSubmit() {
    const docId = document.getElementById('form-doc-id').value;
    const rawTag = document.getElementById('form-location-code').value;
    const formattedTag = formatLocationCode(rawTag);
    document.getElementById('form-location-code').value = formattedTag;

    if (!isValidLocationCode(formattedTag)) {
        if (window.showAlert) window.showAlert("Invalid Location Tag format!", "Please use 2 letters followed by 2 numbers (e.g. AA-00 or A1-04).", "error");
        document.getElementById('form-location-code').focus();
        return;
    }

    const stockMap = getStockMapFromFormRows();
    const hideCheckbox = document.getElementById('form-hide-from-catalog');
    const selectedCategories = getSelectedCategoriesFromForm();

    const itemData = {
        locationCode: formattedTag,
        location: document.getElementById('form-location').value,
        title: document.getElementById('form-title').value,
        price: parseFloat(document.getElementById('form-price').value) || 0,
        categories: selectedCategories.length > 0 ? selectedCategories : ["General"],
        stock: stockMap,
        hideFromCatalog: hideCheckbox ? hideCheckbox.checked : false,
        image: document.getElementById('form-image-path').value.trim(),
        vanguardUrl: document.getElementById('form-vanguard-url').value.trim()
    };

    try {
        if (docId) {
            await updateSupplyItem(docId, itemData);
        } else {
            await createSupplyItem(itemData);
        }
        await refreshSupplyData();
        closeItemModal();
        showToast("Supply item saved!");
    } catch (err) {
        if (window.showAlert) window.showAlert("Failed to save item", err.message, "error");
    }
}

/* --- BULK IMPORT --- */
async function processBulkInventoryImport(itemsArray) {
    let tagCounter = (AppState.supply?.length || 0) + 1;

    const prepared = itemsArray.map(item => ({
        ...item,
        locationCode: item.locationCode
            ? formatLocationCode(item.locationCode)
            : `IN-${String(tagCounter++).padStart(2, '0')}`
    }));

    const { updated, created } = await bulkUpsertSupplyItems(prepared);
    showToast(`Bulk sync complete: ${updated} updated, ${created} created!`);
}