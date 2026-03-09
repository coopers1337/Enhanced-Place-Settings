// ==UserScript==
// @name         Enhanced Place Settings
// @author       cooper (coollarper45)
// @namespace    http://tampermonkey.net/
// @version      1.8
// @description  Adds more settings + unlocks disabled tabs on place config + enhances /develop page
// @match        https://www.pekora.zip/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // ─── Helpers ──────────────────────────────────────────────────────────────────

    async function apiFetch(url, method = 'GET', body = null) {
        const opts = { method, headers: { 'Content-Type': 'application/json' }, credentials: 'include' };
        if (body) opts.body = JSON.stringify(body);
        const r = await fetch(url, opts);
        if (!r.ok) throw new Error(`${method} ${url} → ${r.status}`);
        try { return await r.json(); } catch { return {}; }
    }

    function toast(msg, ok = true) {
        const t = document.createElement('div'); t.textContent = msg;
        Object.assign(t.style, {
            position:'fixed', bottom:'24px', right:'24px', zIndex:99999,
            background: ok ? '#198754' : '#dc3545', color:'#fff',
            padding:'10px 18px', borderRadius:'6px', fontSize:'14px',
            boxShadow:'0 2px 8px rgba(0,0,0,.35)', transition:'opacity .4s',
        });
        document.body.appendChild(t);
        setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 500); }, 2800);
    }

    // ─── /develop page ────────────────────────────────────────────────────────────

    const isDevelopPage = () => location.pathname === '/develop' || location.pathname.startsWith('/develop');
    function isGamesView() {
        const v = new URLSearchParams(location.search).get('View');
        return !v || v === '0';
    }

    function findGameRows() {
        return [...document.querySelectorAll('div[class*="row-0-2-"]')].filter(el =>
            el.querySelector('a[href^="/universes/configure?id="]')
        );
    }
    function findGearBox(rowEl)       { return rowEl.querySelector('div[class*="box-0-2-"]'); }
    function findGearContainer(rowEl) { return rowEl.querySelector('div[class*="container-0-2-"]'); }
    function findVisibilityP(rowEl)   { return rowEl.querySelector('p[class*="visibilityButton-0-2-"]'); }

    function getLiveDropdownClass() {
        const d = document.querySelector('div[class*="boxDropdown-0-2-"]');
        return d ? [...d.classList].find(c => /boxDropdown-0-2-\d+/.test(c)) : 'boxDropdown-0-2-159';
    }
    function getEntryClassFromDropdown(dropdown) {
        const p = dropdown.querySelector('p[class*="boxDropdownEntry-0-2-"]');
        return p ? p.className : null;
    }
    function getLiveEntryClass() {
        const p = document.querySelector('p[class*="boxDropdownEntry-0-2-"]');
        return p ? p.className : 'mb-0 boxDropdownEntry-0-2-160';
    }

    function injectDevelopCSS() {
        if (document.getElementById('es-develop-style')) return;
        const s = document.createElement('style');
        s.id = 'es-develop-style';
        s.textContent = `
            .es-privacy-icon {
                display:inline-block; width:16px; height:15px;
                background-image: url('/img/ico-game_privacy.png');
                background-repeat: no-repeat;
                vertical-align: middle;
                position: relative; top: -1px;
                flex-shrink: 0;
            }
            .es-privacy-public  { background-position: 0 0; }
            .es-privacy-private { background-position: 0 -45px; }
            .es-privacy-friends { background-position: 0 -45px; }
            .es-vis-wrap { display:inline-flex; align-items:center; gap:5px; font-size:13px; }
            [data-es-injected] p { color:black; padding:3px 6px; font-size:12px; font-family:Arial,Helvetica,sans-serif; }
            [data-es-injected] a:hover p { background:#d8d8d8; }
        `;
        document.head.appendChild(s);
    }

    async function fetchGameThumbnails(universeIds) {
        if (!universeIds.length) return {};
        try {
            const data = await apiFetch(`/apisite/thumbnails/v1/games/icons?size=150x150&format=png&universeIds=${universeIds.join(',')}`);
            const map = {};
            (data.data || []).forEach(item => { if (item.imageUrl) map[item.targetId] = item.imageUrl; });
            return map;
        } catch(e) { return {}; }
    }

    function privacyDot(type) {
        const span = document.createElement('span');
        const t = type.toLowerCase();
        span.className = `es-privacy-icon ${t === 'public' ? 'es-privacy-public' : (t === 'friendsonly' || t === 'friends') ? 'es-privacy-friends' : 'es-privacy-private'}`;
        span.title = type;
        return span;
    }

    function getUniversePrivacy(universe) {
        if (!universe.isActive) return 'Private';
        if (universe.privacyType === 'FriendsOnly') return 'FriendsOnly';
        return 'Public';
    }

    function renderVisWrap(container, universe) {
        container.innerHTML = '';
        const type = getUniversePrivacy(universe);
        container.appendChild(privacyDot(type));
        const label = document.createElement('span');
        label.textContent = type === 'FriendsOnly' ? 'Friends Only' : type;
        container.appendChild(label);
    }

    async function fetchAllUniverses() {
        const results = [];
        let cursor = null;
        do {
            const url = `/v1/user/universes?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
            const data = await apiFetch(url);
            (data.data || []).forEach(u => results.push(u));
            cursor = data.nextPageCursor || null;
        } while (cursor);
        return results;
    }

    async function setVisibility(universeId, targetVisibility, universe) {
        if (targetVisibility === 'Private') {
            await apiFetch(`/v1/universes/${universeId}/deactivate`, 'POST');
            universe.isActive = false; universe.privacyType = 'Private';
        } else if (targetVisibility === 'FriendsOnly') {
            await apiFetch(`/v1/universes/${universeId}/activate`, 'POST');
            await apiFetch(`/v2/universes/${universeId}/configuration`, 'PATCH', { isFriendsOnly: true });
            universe.isActive = true; universe.privacyType = 'FriendsOnly';
        } else {
            await apiFetch(`/v1/universes/${universeId}/activate`, 'POST');
            await apiFetch(`/v2/universes/${universeId}/configuration`, 'PATCH', { isFriendsOnly: false });
            universe.isActive = true; universe.privacyType = 'Public';
        }
    }

    function patchVisibility(rowEl, universe) {
        const visP = findVisibilityP(rowEl);
        if (!visP) return;
        visP.innerHTML = '';
        visP.style.cssText = 'display:inline-flex;align-items:center;gap:4px;';
        const wrap = document.createElement('span');
        wrap.className = 'es-vis-wrap';
        wrap.dataset.esVisWrap = '1';
        renderVisWrap(wrap, universe);
        visP.appendChild(wrap);
    }

    // ─── Dropdown close helpers ───────────────────────────────────────────────────
    // We REMOVE dropdowns from the DOM entirely instead of hiding them.

    function removeSiteDropdown(box) {
        // Remove the site-rendered dropdown from the gear container
        const container = box.closest('div[class*="container-0-2-"]') || box.parentElement;
        container?.querySelectorAll('div[class*="boxDropdown-0-2-"]:not([data-es-injected])').forEach(dd => dd.remove());
        // Strip the "open" class from the box so the site doesn't think it's open
        box.classList.remove(...[...box.classList].filter(c => /boxOpen/.test(c)));
    }

    function removeInjectedDropdown(box) {
        const container = box.closest('div[class*="container-0-2-"]') || box.parentElement;
        container?.querySelectorAll('div[data-es-injected]').forEach(dd => dd.remove());
        box.classList.remove(...[...box.classList].filter(c => /boxOpen/.test(c)));
    }

    function closeAllDropdowns() {
        // Close all site-rendered dropdowns
        document.querySelectorAll('div[class*="box-0-2-"]:not([data-es-gear-wired])').forEach(removeSiteDropdown);
        // Close all injected dropdowns
        document.querySelectorAll('div[class*="box-0-2-"][data-es-gear-wired]').forEach(removeInjectedDropdown);
    }

    function injectVisToggleEntry(dropdown, box, universe, rowEl) {
        if (dropdown.querySelector('.es-vis-toggle-entry')) return;
        const entryClass = getEntryClassFromDropdown(dropdown) || getLiveEntryClass();
        const divider = document.createElement('div');
        divider.className = 'divider-top';
        const a = document.createElement('a');
        a.href = '#'; a.className = 'es-vis-toggle-entry';
        const p = document.createElement('p');
        p.className = entryClass;
        const refresh = () => { p.textContent = getUniversePrivacy(universe) === 'Private' ? 'Set Public' : 'Set Private'; };
        refresh();
        a.appendChild(p);
        a.addEventListener('click', async e => {
            e.preventDefault(); e.stopPropagation();
            closeAllDropdowns();
            const next = getUniversePrivacy(universe) === 'Private' ? 'Public' : 'Private';
            try {
                await setVisibility(universe.id, next, universe);
                refresh();
                const wrap = rowEl.querySelector('[data-es-vis-wrap]');
                if (wrap) renderVisWrap(wrap, universe);
                toast(`Set to ${next}`, true);
            } catch(err) { console.error('[ES]', err); toast('Failed.', false); }
        });
        dropdown.appendChild(divider);
        dropdown.appendChild(a);
    }

    function wireGearToggle(box, gearContainer, universe, rowEl) {
        if (box.dataset.esGearWired) return;
        box.dataset.esGearWired = '1';
        box.addEventListener('click', e => {
            e.stopPropagation();
            // Check if our injected dropdown is currently in the DOM (i.e. open)
            const existing = gearContainer.querySelector('div[data-es-injected]');
            // Close everything first
            closeAllDropdowns();
            if (!existing) {
                // Rebuild and insert the dropdown
                const dropdown = buildInjectedDropdown(gearContainer, box, universe, rowEl);
                gearContainer.appendChild(dropdown);
                const openCls = [...box.classList]
                    .find(c => /box-0-2-\d+$/.test(c))
                    ?.replace(/box-0-2-(\d+)$/, 'boxOpen-0-2-$1') || 'boxOpen-0-2-126';
                box.classList.add(openCls);
            }
            // else: it was open, we already removed it above — toggle closed
        });
    }

    function wireSiteBoxInterceptor(box) {
        if (box.dataset.esSiteWired) return;
        box.dataset.esSiteWired = '1';
        box.addEventListener('click', () => {
            // Close all OTHER site rows and all injected rows
            document.querySelectorAll('div[class*="box-0-2-"]:not([data-es-gear-wired])').forEach(b => {
                if (b === box) return;
                removeSiteDropdown(b);
            });
            document.querySelectorAll('div[class*="box-0-2-"][data-es-gear-wired]').forEach(removeInjectedDropdown);
        }, true); // capture — runs before site's own handler
    }

    function buildInjectedDropdown(gearContainer, box, universe, rowEl) {
        const ddClass = getLiveDropdownClass();
        const dropdown = document.createElement('div');
        dropdown.className = ddClass;
        dropdown.dataset.esInjected = '1';
        dropdown.style.cssText = 'top:24px; right:-13px; width:100px; border:1px solid #777777; z-index:99; position:absolute; background:rgb(224,224,224);';

        function makeEntry(label, href, onClick) {
            const a = document.createElement('a'); a.href = href;
            const p = document.createElement('p');
            p.className = getLiveEntryClass(); p.textContent = label;
            a.appendChild(p);
            if (onClick) {
                a.addEventListener('click', e => {
                    e.preventDefault(); e.stopPropagation();
                    // Remove this dropdown from DOM
                    dropdown.remove();
                    box.classList.remove(...[...box.classList].filter(c => /boxOpen/.test(c)));
                    onClick(e);
                });
            }
            return a;
        }
        function makeDivider() { const d = document.createElement('div'); d.className = 'divider-top'; return d; }

        dropdown.appendChild(makeEntry('Configure Game',        `/universes/configure?id=${universe.id}`));
        dropdown.appendChild(makeEntry('Configure Start Place', `/places/${universe.rootPlaceId}/update`));
        dropdown.appendChild(makeDivider());
        dropdown.appendChild(makeEntry('Create Badge',          `/develop?universeId=${universe.id}&View=21`));
        dropdown.appendChild(makeEntry('Create Pass',           `/develop?universeId=${universe.id}&View=34`));
        dropdown.appendChild(makeEntry('Developer Stats',       `/creations/games/${universe.id}/stats`));
        dropdown.appendChild(makeDivider());
        dropdown.appendChild(makeEntry('Advertise',             `/My/CreateUserAd.aspx?targetId=${universe.rootPlaceId}&targetType=asset`));
        dropdown.appendChild(makeDivider());
        dropdown.appendChild(makeEntry('Shut Down All Servers', '#', async () => {
            try { await apiFetch(`/v1/universes/${universe.id}/shutdown-all-servers`, 'POST'); toast('All servers shut down.', true); }
            catch(err) { console.error('[ES]', err); toast('Shutdown failed.', false); }
        }));
        dropdown.appendChild(makeDivider());

        const visA = document.createElement('a'); visA.href = '#'; visA.className = 'es-vis-toggle-entry';
        const visP = document.createElement('p'); visP.className = getLiveEntryClass();
        const refreshVis = () => { visP.textContent = getUniversePrivacy(universe) === 'Private' ? 'Set Public' : 'Set Private'; };
        refreshVis(); visA.appendChild(visP);
        visA.addEventListener('click', async e => {
            e.preventDefault(); e.stopPropagation();
            dropdown.remove();
            box.classList.remove(...[...box.classList].filter(c => /boxOpen/.test(c)));
            const next = getUniversePrivacy(universe) === 'Private' ? 'Public' : 'Private';
            try {
                await setVisibility(universe.id, next, universe);
                refreshVis();
                const wrap = rowEl.querySelector('[data-es-vis-wrap]');
                if (wrap) renderVisWrap(wrap, universe);
                toast(`Set to ${next}`, true);
            } catch(err) { console.error('[ES]', err); toast('Failed.', false); }
        });
        dropdown.appendChild(visA);

        return dropdown;
    }

    function buildFullDropdown(gearContainer, box, universe, rowEl) {
        // Remove any stale site or injected dropdowns
        gearContainer.querySelectorAll('div[class*="boxDropdown-0-2-"], div[data-es-injected]').forEach(el => el.remove());
        wireGearToggle(box, gearContainer, universe, rowEl);
    }

    function buildMissingGameRow(universe, existingRow) {
        const row = existingRow.cloneNode(true);
        delete row.dataset.esPatchedDevelop;
        row.dataset.esUniverseId = universe.id;

        const thumbLink = row.querySelector('.col-2 a');
        if (thumbLink) thumbLink.href = `/games/${universe.rootPlaceId}/--`;

        const img = row.querySelector('.col-2 img');
        if (img) { img.src = '/img/placeholder/icon_one.png'; img.removeAttribute('style'); }

        const nameLink = row.querySelector('.col-9 > p > a');
        if (nameLink) { nameLink.href = `/universes/configure?id=${universe.id}`; nameLink.textContent = universe.name; }

        const startLabel = row.querySelector('[class*="startPlaceLabel-"]');
        const startLink = startLabel?.parentElement?.querySelector('a');
        if (startLink) {
            const slug = universe.name.trim().replace(/[^a-zA-Z0-9]/g, '-');
            startLink.href = `/games/${universe.rootPlaceId}/${slug}`;
            startLink.textContent = universe.name;
        }

        const visP = findVisibilityP(row);
        if (visP) { visP.innerHTML = ''; visP.removeAttribute('style'); }

        // Remove ALL dropdowns from the cloned row
        row.querySelectorAll('div[class*="boxDropdown-0-2-"], div[data-es-injected]').forEach(el => el.remove());
        row.querySelectorAll('.es-vis-toggle-entry, [data-es-vis-wrap]').forEach(el => el.remove());
        row.querySelectorAll('div[class*="box-0-2-"]').forEach(b => {
            b.classList.remove(...[...b.classList].filter(c => /boxOpen/.test(c)));
            delete b.dataset.esGearWired;
            delete b.dataset.esSiteWired;
        });
        const gc = findGearContainer(row);
        if (gc) gc.removeAttribute('style');

        return row;
    }

    // ─── Main develop enhancer ────────────────────────────────────────────────────

    let developUniverses = null;
    let developDone = false;

    function startDevelopObserver() {
        let debounce = null;
        new MutationObserver(() => {
            if (!isDevelopPage() || !isGamesView() || developDone) return;
            clearTimeout(debounce);
            debounce = setTimeout(tryEnhanceDevelop, 80);
        }).observe(document.documentElement, { childList: true, subtree: true });
    }

    async function tryEnhanceDevelop() {
        if (!isDevelopPage() || !isGamesView() || developDone) return;
        const rows = findGameRows();
        if (!rows.length) return;

        developDone = true;

        injectDevelopCSS();

        if (!developUniverses) {
            try { developUniverses = await fetchAllUniverses(); }
            catch(e) { console.error('[ES] fetchAllUniverses failed', e); developDone = false; return; }
        }

        const byUniverseId = {};
        developUniverses.forEach(u => { byUniverseId[u.id] = u; });

        const allUniverseIds = developUniverses.map(u => u.id);
        const thumbMap = await fetchGameThumbnails(allUniverseIds);

        // Close any open dropdown when clicking outside
        document.addEventListener('click', e => {
            if (!e.target.closest('div[class*="container-0-2-"]')) {
                closeAllDropdowns();
            }
        }, true);

        // Patch existing site rows
        findGameRows().forEach(rowEl => {
            if (rowEl.dataset.esPatchedDevelop) return;
            const cfgLink = rowEl.querySelector('a[href^="/universes/configure?id="]');
            if (!cfgLink) return;
            const uid = parseInt(cfgLink.href.split('id=')[1]);
            const universe = byUniverseId[uid];
            if (!universe) return;

            rowEl.dataset.esPatchedDevelop = '1';
            patchVisibility(rowEl, universe);

            const img = rowEl.querySelector('.col-2 img');
            if (img && thumbMap[uid]) img.src = thumbMap[uid];

            const gearContainer = findGearContainer(rowEl);
            const box = findGearBox(rowEl);
            if (gearContainer && box) {
                // Remove any existing site dropdown immediately
                gearContainer.querySelectorAll('div[class*="boxDropdown-0-2-"]').forEach(el => el.remove());

                // Wire the site box so clicking it closes all others
                wireSiteBoxInterceptor(box);

                // Watch for the site trying to inject a dropdown; remove it and add our entry instead
                new MutationObserver((mutations, mo) => {
                    mutations.forEach(m => {
                        m.addedNodes.forEach(node => {
                            if (node.nodeType === 1 && node.matches('div[class*="boxDropdown-0-2-"]:not([data-es-injected])')) {
                                // Site just injected its dropdown — add our toggle entry to it
                                injectVisToggleEntry(node, box, universe, rowEl);
                            }
                        });
                    });
                }).observe(gearContainer, { childList: true });
            }
        });

        // Remove stale injected rows
        document.querySelectorAll('[data-es-universe-id]').forEach(el => el.remove());

        const existingIds = new Set();
        findGameRows().forEach(rowEl => {
            const cfgLink = rowEl.querySelector('a[href^="/universes/configure?id="]');
            if (cfgLink) existingIds.add(parseInt(cfgLink.href.split('id=')[1]));
        });

        const existingRow = findGameRows()[0];
        const gamesContainer = existingRow?.parentElement;

        if (gamesContainer) {
            const frag = document.createDocumentFragment();
            developUniverses.forEach(universe => {
                if (existingIds.has(universe.id)) return;
                const newRow = buildMissingGameRow(universe, existingRow);
                const img = newRow.querySelector('.col-2 img');
                if (img) img.src = thumbMap[universe.id] || '/img/placeholder/icon_one.png';
                newRow.dataset.esPatchedDevelop = '1';
                patchVisibility(newRow, universe);
                frag.appendChild(newRow);
            });
            gamesContainer.appendChild(frag);

            // Wire injected-row gear buttons after they're in the DOM
            document.querySelectorAll('[data-es-universe-id]').forEach(newRow => {
                const uid = parseInt(newRow.dataset.esUniverseId);
                const universe = byUniverseId[uid];
                if (!universe) return;
                const gearContainer = findGearContainer(newRow);
                const box = findGearBox(newRow);
                if (gearContainer && box) buildFullDropdown(gearContainer, box, universe, newRow);
            });
        }

        // Wire site box interceptors on all non-injected boxes
        document.querySelectorAll('div[class*="box-0-2-"]:not([data-es-gear-wired])').forEach(wireSiteBoxInterceptor);
    }

    // ─── SPA nav handling ─────────────────────────────────────────────────────────

    function patchHistory() {
        const w = fn => function(...a) { const r = fn.apply(this, a); window.dispatchEvent(new Event('locationchange')); return r; };
        history.pushState    = w(history.pushState);
        history.replaceState = w(history.replaceState);
        window.addEventListener('popstate', () => window.dispatchEvent(new Event('locationchange')));
    }

    let lastPath = location.pathname + location.search;

    window.addEventListener('locationchange', () => {
        const cur = location.pathname + location.search;
        if (cur === lastPath) return;
        lastPath = cur;

        if (isDevelopPage() && isGamesView()) {
            document.querySelectorAll('[data-es-patched-develop]').forEach(el => {
                delete el.dataset.esPatchedDevelop;
                const visP = findVisibilityP(el);
                if (visP) { visP.innerHTML = ''; visP.removeAttribute('style'); }
            });
            document.querySelectorAll('[data-es-universe-id]').forEach(el => el.remove());
            document.querySelectorAll('[data-es-gear-wired]').forEach(el => delete el.dataset.esGearWired);
            developUniverses = null;
            developDone = false;
            setTimeout(tryEnhanceDevelop, 150);
        } else if (isUpdatePage(location.pathname)) {
            const newId = getPlaceId();
            if (injected && newId !== placeIdStr) { fullCleanup(); }
            if (!injected) { waitForSSPThenInit(); }
        } else {
            fullCleanup();
        }
    });

    setInterval(() => {
        const cur = location.pathname + location.search;
        if (cur !== lastPath) { lastPath = cur; window.dispatchEvent(new Event('locationchange')); }
    }, 200);

    // ─── Place config page ────────────────────────────────────────────────────────

    function getPlaceId(path) {
        const m = (path || location.pathname).match(/\/places\/(\d+)\/update/);
        return m ? m[1] : null;
    }
    function isUpdatePage(path) { return !!getPlaceId(path || location.pathname); }

    function makeLabel(text) {
        const p = document.createElement('p');
        p.className = 'mb-0 fw-bold mt-2'; p.textContent = text; return p;
    }

    const OUR_BTN_IDS = ['es-save','es-cancel','es-perms-add-btn','es-vh-next','es-vh-prev','es-games-create-btn'];
    function liveClass(pat, excludeIds = []) {
        for (const btn of document.querySelectorAll('button')) {
            if (excludeIds.includes(btn.id)) continue;
            if (pat.test(btn.className)) return btn.className;
        }
        return null;
    }
    const saveBtnClass   = () => liveClass(/continueButton/, OUR_BTN_IDS);
    const cancelBtnClass = () => liveClass(/cancelButton/,   OUR_BTN_IDS);

    function makeBtn(label, id, type, onClick) {
        const btn = document.createElement('button');
        btn.id = id; btn.type = 'button'; btn.textContent = label;
        const cls = type === 'save' ? saveBtnClass() : cancelBtnClass();
        if (cls) btn.className = cls;
        btn.addEventListener('click', onClick);
        new MutationObserver(() => {
            const fresh = type === 'save' ? saveBtnClass() : cancelBtnClass();
            if (fresh && fresh !== btn.className) btn.className = fresh;
        }).observe(btn, { attributes:true, attributeFilter:['class'] });
        return btn;
    }

    function wrapBtn(btn, side = 'save') {
        const o = document.createElement('div');
        o.className = side === 'save' ? 'd-inline-block' : 'd-inline-block ms-4';
        const i = document.createElement('div');
        i.appendChild(btn); o.appendChild(i); return o;
    }

    let _cachedSelectClass = null;
    function getLiveSelectClass() {
        if (_cachedSelectClass !== null) return _cachedSelectClass;
        const ssp = getSSP(); if (!ssp) return null;
        const ours = new Set(['es-visibility','es-avatar','es-teamcreate']);
        for (const s of ssp.querySelectorAll('select')) {
            if (!ours.has(s.id)) { _cachedSelectClass = s.className || ''; return _cachedSelectClass; }
        }
        return null;
    }
    function makeSelect(options, cur) {
        const sel = document.createElement('select');
        const cls = getLiveSelectClass(); if (cls) sel.className = cls;
        for (const {value, label} of options) {
            const o = document.createElement('option');
            o.value = value; o.textContent = label;
            if (value === String(cur)) o.selected = true;
            sel.appendChild(o);
        }
        return sel;
    }
    function syncSelectClasses() {
        _cachedSelectClass = null;
        const cls = getLiveSelectClass();
        ['es-visibility','es-avatar','es-teamcreate'].forEach(id => {
            const s = document.getElementById(id); if (!s) return;
            if (cls) { if (s.className !== cls) s.className = cls; } else s.removeAttribute('class');
        });
    }

    function injectTableCSS() {
        if (document.getElementById('es-table-style')) return;
        const style = document.createElement('style');
        style.id = 'es-table-style';
        style.textContent = `
            table.es-table { width:100%; border-collapse:collapse; }
            table.es-table thead { background:var(--white-color-hover); border-top:1px solid #b9b9b9; border-bottom:2px solid var(--background-color); }
            table.es-table th { color:var(--text-color-primary); padding:5px; border-right:2px solid #e1e1e1; font-weight:normal; text-align:left; }
            table.es-table th:last-child { border-right:none; }
            table.es-table tbody tr { border-bottom:1px solid var(--white-color-hover); }
            table.es-table td { padding:5px; color:var(--text-color-primary); font-size:14px; vertical-align:middle; }
            .es-place-card { display:flex; align-items:center; gap:12px; padding:10px 12px; margin-bottom:0; }
            .es-place-card img { width:52px; height:52px; object-fit:cover; border-radius:4px; background:#ccc; flex-shrink:0; }
            .es-place-card-info { flex:1; min-width:0; }
            .es-place-card-name { font-weight:bold; font-size:14px; color:var(--text-color-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
            .es-place-card-id { font-size:11px; color:var(--text-color-secondary,#888); margin-top:1px; }
            .es-places-section-label { font-size:11px; font-weight:bold; text-transform:uppercase; letter-spacing:.05em; color:var(--text-color-secondary,#888); padding:8px 12px 4px; margin-top:4px; }
            .es-places-divider { border:none; border-top:1px solid var(--white-color-hover,#e1e1e1); margin:6px 0; }
            .es-games-grid { display:flex; flex-direction:column; border:1px solid var(--white-color-hover,#e1e1e1); border-radius:6px; overflow:hidden; margin-top:4px; }
            .es-place-card:not(:last-child) { border-bottom:1px solid var(--white-color-hover,#e1e1e1); }
        `;
        document.head.appendChild(style);
    }

    function makeTable(headers) {
        injectTableCSS();
        const table = document.createElement('table'); table.className = 'es-table';
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        headers.forEach(h => { const th = document.createElement('th'); th.textContent = h; headRow.appendChild(th); });
        thead.appendChild(headRow); table.appendChild(thead);
        const tbody = document.createElement('tbody'); table.appendChild(tbody);
        return { table, tbody };
    }

    function makeRow(cells, widths) {
        const tr = document.createElement('tr');
        cells.forEach((content, i) => {
            const td = document.createElement('td');
            if (widths && widths[i]) td.style.width = widths[i];
            if (content === null || content === undefined || content === '') {}
            else if (typeof content === 'string' || typeof content === 'number') td.textContent = String(content);
            else if (content instanceof HTMLElement) td.appendChild(content);
            else if (content && content.html) td.innerHTML = content.html;
            tr.appendChild(td);
        });
        return tr;
    }

    let universeId = null, placeIdStr = null, universeConfig = {}, originalValues = {};
    let injected = false, ourPanelActive = false, sidebarObs = null, mutating = false;

    const SC = { wrapper:'', selected:'', disabled:'', text:'', textSelected:'' };

    function detectSidebarClasses(col) {
        for (const a of col.querySelectorAll('a')) {
            for (const c of a.classList) {
                if (!SC.wrapper  && /^wrapper-0-2-\d+$/.test(c))         SC.wrapper  = c;
                if (!SC.selected && /^wrapperSelected-0-2-\d+$/.test(c)) SC.selected = c;
                if (!SC.disabled && /^wrapperDisabled-0-2-\d+$/.test(c)) SC.disabled = c;
            }
            const sp = a.querySelector('span');
            if (sp) for (const c of sp.classList) {
                if (!SC.text         && /^text-0-2-\d+$/.test(c))         SC.text         = c;
                if (!SC.textSelected && /^textSelected-0-2-\d+$/.test(c)) SC.textSelected = c;
            }
        }
    }

    function scAdd(el, cls)   { if (el && cls) el.classList.add(cls); }
    function scRemove(el, cls){ if (el && cls) el.classList.remove(cls); }
    function scHas(el, cls)   { return !!(el && cls && el.classList.contains(cls)); }
    function scDisabledSel()  { return SC.disabled ? `.${SC.disabled}` : '[data-es-never]'; }

    const CUSTOM_PANELS = ['es-panel','es-perms-panel','es-vh-panel','es-games-panel'];
    const UNLOCKED_TABS = { 'Permissions':'es-perms-panel', 'Version History':'es-vh-panel', 'Games':'es-games-panel' };

    function getSSP()         { return document.querySelector('.container.ssp'); }
    function getSidebarCol()  { const s = getSSP(); return s ? s.querySelector('.col-2 .col-12') : null; }
    function getContentArea() { const s = getSSP(); return s ? s.querySelector('.col-10') : null; }

    function fullCleanup() {
        ourPanelActive = false; universeId = null; placeIdStr = null; universeConfig = {}; originalValues = {};
        injected = false; mutating = false; _cachedSelectClass = null;
        if (sidebarObs) { sidebarObs.disconnect(); sidebarObs = null; }
        [...CUSTOM_PANELS, 'es-tab'].forEach(id => document.getElementById(id)?.remove());
    }

    function waitForSSPThenInit() {
        if (getSSP() && getSidebarCol()) { init(); return; }
        const mo = new MutationObserver(() => { if (getSSP() && getSidebarCol()) { mo.disconnect(); init(); } });
        mo.observe(document.documentElement, { childList:true, subtree:true });
        const poll = setInterval(() => {
            if (!isUpdatePage()) { clearInterval(poll); mo.disconnect(); return; }
            if (getSSP() && getSidebarCol()) { clearInterval(poll); mo.disconnect(); init(); }
        }, 300);
    }

    async function init() {
        if (injected) return;
        placeIdStr = getPlaceId(); if (!placeIdStr) return;
        try { const d = await apiFetch(`/universes/get-universe-containing-place?placeid=${placeIdStr}`); universeId = d.UniverseId; }
        catch(e) { console.error('[ES]', e); return; }
        try { universeConfig = await apiFetch(`/v1/universes/${universeId}/configuration`); }
        catch(e) { console.warn('[ES]', e); }
        waitForSidebar();
    }

    function waitForSidebar() {
        if (tryInject()) return;
        const mo = new MutationObserver(() => { if (tryInject()) mo.disconnect(); });
        mo.observe(document.body, { childList:true, subtree:true });
    }

    function tryInject() {
        if (injected) return true;
        const col = getSidebarCol(), content = getContentArea();
        if (!col || !content) return false;
        detectSidebarClasses(col);
        injected = true;
        attachDelegatedClick(getSSP());
        unlockDisabledTabs(col);
        injectSidebarTab(col);
        injectExtraPanel(content);
        injectPermissionsPanel(content);
        injectVersionHistoryPanel(content);
        injectGamesPanel(content);
        startSidebarObserver(col);
        return true;
    }

    function showCustomPanel(panelId) {
        CUSTOM_PANELS.forEach(id => { const p = document.getElementById(id); if (p) p.style.display = id === panelId ? 'flex' : 'none'; });
        hideReactRows(true);
    }
    function hideCustomPanels() {
        CUSTOM_PANELS.forEach(id => { const p = document.getElementById(id); if (p) p.style.display = 'none'; });
        hideReactRows(false);
    }
    function hideReactRows(hide) {
        const c = getContentArea(); if (!c) return;
        c.querySelectorAll(':scope > .row, :scope > div').forEach(el => {
            if (CUSTOM_PANELS.includes(el.id)) return;
            el.style.display = hide ? 'none' : '';
        });
    }

    function deselectAllTabs(col) {
        col.querySelectorAll('a').forEach(a => { scRemove(a, SC.selected); scRemove(a.querySelector('span'), SC.textSelected); });
    }
    function selectTab(tabEl, col) {
        deselectAllTabs(col); scAdd(tabEl, SC.selected); scAdd(tabEl.querySelector('span'), SC.textSelected);
    }

    function hookUnlockedTab(a, label, col) {
        scRemove(a, SC.disabled); a.dataset.esUnlocked = label; a.href = '#';
        const fresh = a.cloneNode(true); a.replaceWith(fresh);
        fresh.addEventListener('click', e => {
            e.preventDefault(); e.stopImmediatePropagation();
            ourPanelActive = label;
            pauseObserver(() => selectTab(fresh, col));
            showCustomPanel(UNLOCKED_TABS[label]);
        });
    }
    function unlockDisabledTabs(col) {
        col.querySelectorAll(`a${scDisabledSel()}`).forEach(a => {
            const label = a.querySelector('span')?.textContent?.trim();
            if (UNLOCKED_TABS[label]) hookUnlockedTab(a, label, col);
        });
    }
    function reUnlockDisabledTabs(col) {
        col.querySelectorAll('a').forEach(a => {
            const label = a.querySelector('span')?.textContent?.trim();
            if (!UNLOCKED_TABS[label]) return;
            if (scHas(a, SC.disabled) || !a.dataset.esUnlocked) hookUnlockedTab(a, label, col);
        });
    }

    function attachDelegatedClick(ssp) {
        if (!ssp) return;
        ssp.addEventListener('click', e => {
            const link = e.target.closest('a');
            if (!link) return;
            if (link.id === 'es-tab') return;
            if (link.dataset.esUnlocked) return;
            if (!getSidebarCol()?.contains(link)) return;
            ourPanelActive = false; hideCustomPanels();
            pauseObserver(() => {
                const col = getSidebarCol(); if (!col) return;
                const esTab = document.getElementById('es-tab');
                scRemove(esTab, SC.selected); scRemove(esTab?.querySelector('span'), SC.textSelected);
                col.querySelectorAll('a[data-es-unlocked]').forEach(a => {
                    scRemove(a, SC.selected); scRemove(a.querySelector('span'), SC.textSelected);
                });
            });
        }, true);
    }

    function startSidebarObserver(col) {
        if (sidebarObs) sidebarObs.disconnect();
        sidebarObs = new MutationObserver(() => {
            if (mutating) return;
            if (!document.getElementById('es-tab')) pauseObserver(() => col.appendChild(buildEsTab()));
            reUnlockDisabledTabs(col);
            if (ourPanelActive) {
                const activeEl = ourPanelActive === 'extra'
                    ? document.getElementById('es-tab')
                    : col.querySelector(`a[data-es-unlocked="${ourPanelActive}"]`);
                if (activeEl && !scHas(activeEl, SC.selected)) pauseObserver(() => selectTab(activeEl, col));
                col.querySelectorAll('a:not(#es-tab):not([data-es-unlocked])').forEach(a => {
                    if (scHas(a, SC.selected)) pauseObserver(() => { scRemove(a, SC.selected); scRemove(a.querySelector('span'), SC.textSelected); });
                });
                const panelId = ourPanelActive === 'extra' ? 'es-panel' : UNLOCKED_TABS[ourPanelActive];
                if (panelId) showCustomPanel(panelId);
            } else {
                const esTab = document.getElementById('es-tab');
                if (scHas(esTab, SC.selected)) pauseObserver(() => { scRemove(esTab, SC.selected); scRemove(esTab.querySelector('span'), SC.textSelected); });
                col.querySelectorAll('a[data-es-unlocked]').forEach(a => {
                    if (scHas(a, SC.selected)) pauseObserver(() => { scRemove(a, SC.selected); scRemove(a.querySelector('span'), SC.textSelected); });
                });
                CUSTOM_PANELS.forEach(id => { const p = document.getElementById(id); if (p && p.style.display !== 'none') p.style.display = 'none'; });
            }
        });
        sidebarObs.observe(col, { childList:true, subtree:true, attributes:true, attributeFilter:['class'] });
    }

    function pauseObserver(fn) {
        if (!sidebarObs) { fn(); return; }
        mutating = true; sidebarObs.disconnect();
        try { fn(); } finally {
            const col = getSidebarCol();
            if (col) sidebarObs.observe(col, { childList:true, subtree:true, attributes:true, attributeFilter:['class'] });
            mutating = false;
        }
    }

    function buildEsTab() {
        const tab = document.createElement('a');
        tab.id = 'es-tab'; tab.href = '#'; tab.className = SC.wrapper || 'wrapper-0-2-40';
        const span = document.createElement('span');
        span.className = SC.text || 'text-0-2-43'; span.textContent = 'Extra Settings';
        tab.appendChild(span);
        tab.addEventListener('click', e => {
            e.preventDefault(); if (!isUpdatePage()) return;
            ourPanelActive = 'extra';
            const col = getSidebarCol(); if (col) pauseObserver(() => selectTab(tab, col));
            showCustomPanel('es-panel'); syncSelectClasses();
        });
        return tab;
    }

    function injectSidebarTab(col) { if (!document.getElementById('es-tab')) col.appendChild(buildEsTab()); }

    function injectExtraPanel(contentArea) {
        if (document.getElementById('es-panel')) return;
        const panel = document.createElement('div');
        panel.id = 'es-panel'; panel.className = 'row mt-4'; panel.style.display = 'none';
        const inner = document.createElement('div'); inner.className = 'col-6';
        const h = document.createElement('h2'); h.className = 'fw-bolder mb-4'; h.textContent = 'Extra Settings';
        inner.appendChild(h);

        function deriveVis(cfg) {
            if (cfg.privacyType === 'Private') return 'Private';
            if (cfg.isFriendsOnly || cfg.privacyType === 'FriendsOnly') return 'FriendsOnly';
            return 'Public';
        }

        inner.appendChild(makeLabel('Game Visibility:'));
        const visSelect = makeSelect([{value:'Public',label:'Public'},{value:'FriendsOnly',label:'Friends Only'},{value:'Private',label:'Private'}], deriveVis(universeConfig));
        visSelect.id = 'es-visibility'; inner.appendChild(visSelect);

        inner.appendChild(makeLabel('Avatar Type:'));
        const avatarSelect = makeSelect([{value:'PlayerChoice',label:'Player Choice (R6 & R15)'},{value:'MorphToR6',label:'R6 Only'},{value:'MorphToR15',label:'R15 Only'}], universeConfig.universeAvatarType || 'PlayerChoice');
        avatarSelect.id = 'es-avatar'; inner.appendChild(avatarSelect);

        inner.appendChild(makeLabel('Team Create (Cloud Edit):'));
        const tcSelect = makeSelect([{value:'false',label:'Disabled'},{value:'true',label:'Enabled'}], 'false');
        tcSelect.id = 'es-teamcreate'; inner.appendChild(tcSelect);

        const tcPromise = universeId
            ? apiFetch(`/v1/universes/${universeId}/teamcreate`).then(d => { tcSelect.value = String(d.isEnabled ?? false); }).catch(() => {})
            : Promise.resolve();
        tcPromise.then(() => { originalValues = { visibility: visSelect.value, avatarType: avatarSelect.value, teamCreate: tcSelect.value }; });

        const btnRow = document.createElement('div'); btnRow.className = 'mt-4';
        const saveBtn   = makeBtn('Save',   'es-save',   'save',   () => saveExtraSettings({visSelect, avatarSelect, tcSelect}));
        const cancelBtn = makeBtn('Cancel', 'es-cancel', 'cancel', () => {
            ourPanelActive = false; hideCustomPanels();
            getSidebarCol()?.querySelector(`a:not(#es-tab):not([data-es-unlocked]):not(.${SC.disabled})`)?.click();
        });
        btnRow.appendChild(wrapBtn(saveBtn, 'save')); btnRow.appendChild(wrapBtn(cancelBtn, 'cancel'));
        inner.appendChild(btnRow); panel.appendChild(inner); contentArea.appendChild(panel);

        new MutationObserver(() => { if (panel.style.display !== 'none') syncSelectClasses(); })
            .observe(panel, { attributes:true, attributeFilter:['style'] });
    }

    function injectPermissionsPanel(contentArea) {
        if (document.getElementById('es-perms-panel')) return;
        const panel = document.createElement('div');
        panel.id = 'es-perms-panel'; panel.className = 'row mt-4'; panel.style.display = 'none';
        const inner = document.createElement('div'); inner.className = 'col-9';
        const h = document.createElement('h2'); h.className = 'fw-bolder mb-4'; h.textContent = 'Permissions';
        inner.appendChild(h);
        const status = document.createElement('p'); status.className = 'mb-2'; status.textContent = 'Loading…';
        inner.appendChild(status);
        const widths = ['15%','35%','20%','30%'];
        const { table, tbody } = makeTable(['User ID','Username','Permission','']);
        inner.appendChild(table);
        const addRow = document.createElement('div');
        addRow.className = 'mt-3'; addRow.style.cssText = 'display:flex;gap:8px;align-items:center;';
        const addInput = document.createElement('input');
        addInput.type = 'text'; addInput.className = 'w-50'; addInput.placeholder = 'Username to add…';
        const addBtn = makeBtn('Add Editor', 'es-perms-add-btn', 'save', async () => {
            const u = addInput.value.trim(); if (!u) { toast('Enter a username.', false); return; }
            await addPermission(u, tbody, status, widths); addInput.value = '';
        });
        addRow.appendChild(addInput); addRow.appendChild(wrapBtn(addBtn, 'save'));
        inner.appendChild(addRow); panel.appendChild(inner); contentArea.appendChild(panel);
        let loaded = false;
        new MutationObserver(() => {
            if (panel.style.display !== 'none' && !loaded) { loaded = true; loadPermissions(tbody, status, widths); }
        }).observe(panel, { attributes:true, attributeFilter:['style'] });
    }

    async function loadPermissions(tbody, status, widths) {
        try {
            status.textContent = 'Loading…';
            const data = await apiFetch(`/v2/universes/${universeId}/permissions`);
            tbody.innerHTML = '';
            const perms = data.data || [];
            if (!perms.length) { status.textContent = 'No editors added yet.'; return; }
            status.textContent = '';
            perms.forEach(p => appendPermRow(tbody, p.userId, p.userName, widths));
        } catch(e) { status.textContent = 'Failed to load.'; console.error('[ES]', e); }
    }

    function appendPermRow(tbody, userId, username, widths) {
        const delBtn = makeBtn('Remove', `es-del-${userId}`, 'cancel', async () => {
            try {
                await apiFetch(`/v2/universes/${universeId}/permissions_batched`, 'DELETE', [{ subjectId:userId, subjectType:'User', action:'Edit' }]);
                tr.remove(); toast('Removed.', true);
            } catch(e) { console.error('[ES]', e); toast('Failed.', false); }
        });
        delBtn.style.cssText = 'font-size:12px;padding:2px 8px;';
        const tr = makeRow(['' + userId, username || '—', 'Edit', delBtn], widths);
        tr.dataset.userId = String(userId); tbody.appendChild(tr);
    }

    async function addPermission(username, tbody, status, widths) {
        try {
            const r = await apiFetch(`/users/get-by-username?username=${encodeURIComponent(username)}`);
            const userId = r.Id || r.id;
            if (!userId) { toast('User not found.', false); return; }
            if (tbody.querySelector(`tr[data-user-id="${userId}"]`)) { toast('Already added.', false); return; }
            await apiFetch(`/v2/universes/${universeId}/permissions_batched`, 'POST', [{ subjectId:userId, subjectType:'User', action:'Edit' }]);
            appendPermRow(tbody, userId, username, widths); toast(`Added ${username}.`, true);
        } catch(e) { console.error('[ES]', e); toast('Failed.', false); }
    }

    function injectVersionHistoryPanel(contentArea) {
        if (document.getElementById('es-vh-panel')) return;
        const panel = document.createElement('div');
        panel.id = 'es-vh-panel'; panel.className = 'row mt-4'; panel.style.display = 'none';
        const inner = document.createElement('div'); inner.className = 'col-9';
        const h = document.createElement('h2'); h.className = 'fw-bolder mb-4'; h.textContent = 'Version History';
        inner.appendChild(h);
        const status = document.createElement('p'); status.className = 'mb-2'; status.textContent = 'Loading…';
        inner.appendChild(status);
        const widths = ['10%','30%','35%','25%'];
        const { table, tbody } = makeTable(['#','Created','Status','']);
        inner.appendChild(table);
        let nextCursor = null, prevCursor = null;
        const pageRow = document.createElement('div'); pageRow.className = 'mt-2'; pageRow.style.cssText = 'display:flex;gap:8px;';
        const prevBtn = makeBtn('← Prev', 'es-vh-prev', 'cancel', async () => loadVersions(prevCursor));
        const nextBtn = makeBtn('Next →', 'es-vh-next', 'save',   async () => loadVersions(nextCursor));
        prevBtn.disabled = true; nextBtn.disabled = true;
        pageRow.appendChild(wrapBtn(prevBtn, 'cancel')); pageRow.appendChild(wrapBtn(nextBtn, 'save'));
        inner.appendChild(pageRow); panel.appendChild(inner); contentArea.appendChild(panel);

        async function loadVersions(cursor) {
            try {
                status.textContent = 'Loading…'; tbody.innerHTML = '';
                const url = `/apisite/develop/v1/assets/${placeIdStr}/published-versions?limit=10&sortOrder=Desc` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
                const data = await apiFetch(url);
                const items = data.data || [];
                prevCursor = data.previousPageCursor || null; nextCursor = data.nextPageCursor || null;
                prevBtn.disabled = !prevCursor; nextBtn.disabled = !nextCursor;
                if (!items.length) { status.textContent = 'No versions found.'; return; }
                status.textContent = '';
                const maxVer = Math.max(...items.map(v => v.assetVersionNumber));
                const equalVersions = items.filter(v => v.isEqualToCurrentPublishedVersion).map(v => v.assetVersionNumber).sort((a, b) => a - b);
                const oldestEqual = equalVersions.length > 0 ? equalVersions[0] : null;
                const hasMultipleEqual = equalVersions.length > 1;
                items.forEach(v => {
                    const isCurrent = v.assetVersionNumber === maxVer;
                    const isOldestEqual = oldestEqual !== null && v.assetVersionNumber === oldestEqual;
                    let statusContent;
                    if (isCurrent) statusContent = hasMultipleEqual && oldestEqual !== maxVer ? { html:`✔ Current <span style="opacity:.6;font-size:11px;">(Same as #${oldestEqual})</span>` } : '✔ Current';
                    else if (v.isEqualToCurrentPublishedVersion && !isOldestEqual) statusContent = { html:`<span style="color:#198754;font-size:12px;">● Same as #${oldestEqual}</span>` };
                    else statusContent = '';
                    let actionContent;
                    if (!isCurrent) {
                        const rb = makeBtn('Revert', `es-revert-${v.assetVersionNumber}`, 'cancel', async () => {
                            rb.disabled = true; rb.textContent = '…';
                            try {
                                await apiFetch(`/apisite/develop/v1/assets/${placeIdStr}/revert-version?assetVersionNumber=${v.assetVersionNumber}`, 'POST');
                                toast(`Reverted to v${v.assetVersionNumber}!`, true); await loadVersions(null);
                            } catch(e) { console.error('[ES]', e); toast('Revert failed.', false); rb.disabled = false; rb.textContent = 'Revert'; }
                        });
                        rb.style.cssText = 'font-size:12px;padding:2px 8px;'; actionContent = rb;
                    } else actionContent = '';
                    tbody.appendChild(makeRow([v.assetVersionNumber, new Date(v.created).toLocaleString(), statusContent, actionContent], widths));
                });
            } catch(e) { status.textContent = 'Failed to load.'; console.error('[ES]', e); }
        }

        let loaded = false;
        new MutationObserver(() => { if (panel.style.display !== 'none' && !loaded) { loaded = true; loadVersions(null); } })
            .observe(panel, { attributes:true, attributeFilter:['style'] });
    }

    function injectGamesPanel(contentArea) {
        if (document.getElementById('es-games-panel')) return;
        injectTableCSS();
        const panel = document.createElement('div');
        panel.id = 'es-games-panel'; panel.className = 'row mt-4'; panel.style.display = 'none';
        const inner = document.createElement('div'); inner.className = 'col-9';
        const h = document.createElement('h2'); h.className = 'fw-bolder mb-4'; h.textContent = 'Places';
        inner.appendChild(h);
        const status = document.createElement('p'); status.className = 'mb-2'; status.textContent = 'Loading…';
        inner.appendChild(status);
        const grid = document.createElement('div'); grid.className = 'es-games-grid'; inner.appendChild(grid);
        const actionRow = document.createElement('div'); actionRow.className = 'mt-3'; actionRow.style.cssText = 'display:flex;align-items:center;gap:12px;';
        const placeCount = document.createElement('span'); placeCount.style.cssText = 'font-size:13px;color:var(--text-color-secondary,#666);';
        const createBtn = makeBtn('+ New Place', 'es-games-create-btn', 'save', async () => {
            createBtn.disabled = true; createBtn.textContent = 'Creating…';
            try {
                const result = await apiFetch(`/ide/places/createV2?templatePlaceIdToUse=0&universeId=${universeId}`, 'POST');
                const newPlaceId = result.PlaceId || result.placeId;
                if (!newPlaceId) throw new Error('No PlaceId in response');
                toast(`Created place #${newPlaceId}!`, true); await loadPlaces();
            } catch(e) {
                console.error('[ES]', e);
                const msg = e.message || '';
                if (msg.includes('403') || msg.includes('Forbidden')) toast('No permission to create places.', false);
                else if (msg.includes('10')) toast('Max 10 places per universe.', false);
                else toast('Failed to create place.', false);
            } finally { createBtn.disabled = false; createBtn.textContent = '+ New Place'; }
        });
        actionRow.appendChild(wrapBtn(createBtn, 'save')); actionRow.appendChild(placeCount);
        inner.appendChild(actionRow); panel.appendChild(inner); contentArea.appendChild(panel);

        async function loadPlaces() {
            try {
                status.textContent = 'Loading…'; grid.innerHTML = '';
                const data = await apiFetch(`/universes/get-universe-places?universeId=${universeId}`);
                const places = data.Places || data.places || [];
                const rootPlaceId = typeof data.RootPlace === 'object'
                    ? (data.RootPlace?.placeId || data.RootPlace?.PlaceId)
                    : data.RootPlace;
                if (!places.length) { status.textContent = 'No places found.'; placeCount.textContent = ''; return; }
                status.textContent = '';
                placeCount.textContent = `${places.length} / 10 places`;
                createBtn.disabled = places.length >= 10;
                const rootPlace = places.find(p => (p.PlaceId || p.placeId) == rootPlaceId);
                const subPlaces = places.filter(p => (p.PlaceId || p.placeId) != rootPlaceId);
                const startLabel = document.createElement('div'); startLabel.className = 'es-places-section-label'; startLabel.textContent = 'Start Place';
                grid.appendChild(startLabel);
                if (rootPlace) grid.appendChild(makePlaceCard(rootPlace));
                if (subPlaces.length > 0) {
                    const hr = document.createElement('hr'); hr.className = 'es-places-divider'; grid.appendChild(hr);
                    const subLabel = document.createElement('div'); subLabel.className = 'es-places-section-label'; subLabel.textContent = `Other Places (${subPlaces.length})`; grid.appendChild(subLabel);
                    subPlaces.forEach(place => grid.appendChild(makePlaceCard(place)));
                } else {
                    const none = document.createElement('div'); none.style.cssText = 'padding:8px 12px;font-size:13px;color:var(--text-color-secondary,#888);'; none.textContent = 'No other places yet.'; grid.appendChild(none);
                }
            } catch(e) { status.textContent = 'Failed to load places.'; console.error('[ES]', e); }
        }

        function makePlaceCard(place) {
            const pid = place.PlaceId || place.placeId;
            const name = place.Name || place.name || `Place ${pid}`;
            const card = document.createElement('div'); card.className = 'es-place-card';
            const img = document.createElement('img');
            img.src = `/img/placeholder/icon_one.png`;
            img.alt = name;
            img.onerror = () => { img.style.background = '#ccc'; };
            apiFetch(`/apisite/thumbnails/v1/games/icons?size=150x150&format=png&universeIds=${universeId}`)
                .then(d => { const item = (d.data || [])[0]; if (item?.imageUrl) img.src = item.imageUrl; }).catch(() => {});
            card.appendChild(img);
            const info = document.createElement('div'); info.className = 'es-place-card-info';
            const nameEl = document.createElement('div'); nameEl.className = 'es-place-card-name'; nameEl.textContent = name; info.appendChild(nameEl);
            const idEl = document.createElement('div'); idEl.className = 'es-place-card-id'; idEl.textContent = `Place ID: ${pid}`; info.appendChild(idEl);
            card.appendChild(info);
            const cfgBtn = document.createElement('a'); cfgBtn.href = `/places/${pid}/update`; cfgBtn.textContent = 'Configure'; cfgBtn.style.cssText = 'font-size:13px;flex-shrink:0;';
            card.appendChild(cfgBtn);
            return card;
        }

        let loaded = false;
        new MutationObserver(() => { if (panel.style.display !== 'none' && !loaded) { loaded = true; loadPlaces(); } })
            .observe(panel, { attributes:true, attributeFilter:['style'] });
    }

    async function saveExtraSettings({visSelect, avatarSelect, tcSelect}) {
        const cur = { visibility: visSelect.value, avatarType: avatarSelect.value, teamCreate: tcSelect.value };
        const vc = cur.visibility !== originalValues.visibility;
        const ac = cur.avatarType !== originalValues.avatarType;
        const tc = cur.teamCreate !== originalValues.teamCreate;
        if (!vc && !ac && !tc) { toast('No changes to save.', true); return; }
        let ok = true;
        if (ac) { try { await apiFetch(`/v2/universes/${universeId}/configuration`, 'PATCH', { universeAvatarType: cur.avatarType }); originalValues.avatarType = cur.avatarType; } catch(e) { console.error('[ES]', e); ok = false; } }
        if (vc) {
            try {
                if (cur.visibility === 'Private') await apiFetch(`/v1/universes/${universeId}/deactivate`, 'POST');
                else if (cur.visibility === 'FriendsOnly') { await apiFetch(`/v1/universes/${universeId}/activate`, 'POST'); await apiFetch(`/v2/universes/${universeId}/configuration`, 'PATCH', { isFriendsOnly: true }); }
                else { await apiFetch(`/v1/universes/${universeId}/activate`, 'POST'); await apiFetch(`/v2/universes/${universeId}/configuration`, 'PATCH', { isFriendsOnly: false }); }
                originalValues.visibility = cur.visibility;
            } catch(e) { console.error('[ES]', e); ok = false; }
        }
        if (tc) { try { await apiFetch(`/v1/universes/${universeId}/teamcreate`, 'PATCH', { isEnabled: cur.teamCreate === 'true' }); originalValues.teamCreate = cur.teamCreate; } catch(e) { console.error('[ES]', e); ok = false; } }
        toast(ok ? '✔ Settings saved!' : '⚠ Some settings failed.', ok);
    }

    // ─── Entry ───────────────────────────────────────────────────────────────────

    patchHistory();
    startDevelopObserver();

    if (isDevelopPage() && isGamesView()) {
        tryEnhanceDevelop();
    } else if (isUpdatePage()) {
        waitForSSPThenInit();
    }

})();
