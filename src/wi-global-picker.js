// Madeleine · 第十四项：全局世界书看得见、不误触。
// 世界书抽屉顶部「对所有聊天生效的世界书」是官方的 #world_info（<select multiple>）。电脑端官方给它套了 select2，
// 手机端直接露出原生多选小框：选中的只是变个颜色，滑动时一碰就切换。
// 这里把它藏起来（电脑端连同 select2 的容器），原位放一行「已开启」标签（每本一个，× 关掉那一本）和一个「更改」按钮；
// 点「更改」在原位展开带搜索框的勾选列表。顶栏世界书图标旁边一个小数字＝开着几本全局世界书。
//
// 写回方式：× 和勾选都只改 #world_info 对应 option 的 selected，再用 jQuery 触发它的 change——
// 官方的 onWorldInfoChange 是用 jQuery 绑在这个 change 上的（原生 dispatchEvent 接不到），select2 也靠同一个 change 同步，
// 保存由官方自己做，存下来的东西和原生操作一样。
//
// 别处改了选择时跟着刷新：
//   - 斜杠命令 /world、改名、开机载入：官方改完 option 后会 trigger('change') → 接 jQuery 的 change；
//   - 删除、导入新书、改名：官方 updateWorldInfoList 整批删掉重建 option、不发 change → 观察 #world_info 的子节点变化；
//   - 官方每次保存选择后发 WORLDINFO_SETTINGS_UPDATED → 也接；
//   - 只改 option.selected 属性、什么都不发的写法（属性变化观察不到）：世界书抽屉每次打开时再核对一遍。
// 不替换、不包裹任何官方函数。关掉开关：块、角标、类名、监听和观察器全部撤掉，原生框原样显示，选择不变。

const SELECT_ID = 'world_info';
const PANEL_ID = 'WorldInfo';
const ICON_ID = 'WIDrawerIcon';
const ON_CLASS = 'madeleine-wgp-on';
const ANCHOR_CLASS = 'madeleine-wgp-anchor';
const NS = '.madeleineWgp';

const T = {
    none: '没有开启全局世界书',
    change: '更改',
    collapse: '收起',
    remove: (name) => `关闭「${name}」`,
    search: '搜索世界书',
    clear: '清空搜索',
    noBooks: '还没有世界书',
    noMatch: '没有匹配的世界书',
    list: '全部世界书',
    badge: (n) => `开着 ${n} 本全局世界书`,
};

/** 给测试看的计数（只增不减） */
export const wiGlobalPickerStats = { renders: 0, writes: 0, rebuilds: 0 };

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initWiGlobalPicker(api) {
    const { LOG, ctx } = api;
    const stats = wiGlobalPickerStats;

    /** 运行中的一套东西；关着时是 null */
    let run = null;

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    const guard = (fn) => (...args) => {
        try { return fn(...args); } catch (error) { console.warn(LOG, 'wi global picker failed', error); }
    };

    /** 真实的书（官方在没有世界书时放一个 value 为空的占位项） */
    const bookOptions = (select) => [...select.options].filter(o => o.value !== '');

    function readState(select) {
        const books = bookOptions(select).map(o => ({ name: o.text, selected: o.selected }));
        return { books, selected: books.filter(b => b.selected).map(b => b.name) };
    }

    /** 让一个 div 像按钮一样能用键盘触发 */
    function asButton(node, label) {
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
        if (label) node.setAttribute('aria-label', label);
        node.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); node.click(); }
        }, { signal: run?.abort.signal });
        return node;
    }

    // ---------- 写回 ----------

    function write(name, selected) {
        const r = run;
        if (!r) return;
        const option = bookOptions(r.select).find(o => o.text === name);
        if (!option || option.selected === selected) { render(); return; }
        option.selected = selected;
        stats.writes++;
        const $ = window.jQuery;
        if (typeof $ === 'function') $(r.select).trigger('change');
        else r.select.dispatchEvent(new Event('change', { bubbles: true }));
        render();
    }

    // ---------- 画 ----------

    function renderTags(r, state) {
        const key = JSON.stringify(state.selected);
        if (key === r.tagKey && r.tags.childElementCount) return;
        r.tagKey = key;
        r.tags.replaceChildren();
        r.bar.classList.toggle('is-empty', state.selected.length === 0);
        if (!state.selected.length) {
            r.tags.append(el('span', 'madeleine-wgp-empty', T.none));
            return;
        }
        for (const name of state.selected) {
            const tag = el('span', 'madeleine-wgp-tag');
            tag.dataset.name = name;
            const label = el('span', 'madeleine-wgp-tag-name', name);
            label.title = name;
            const x = asButton(el('span', 'madeleine-wgp-tag-x'), T.remove(name));
            x.append(el('i', 'fa-solid fa-xmark'));
            x.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                guard(write)(name, false);
            });
            tag.append(label, x);
            r.tags.append(tag);
        }
    }

    function renderBadge(r, state) {
        const n = state.selected.length;
        r.badge.textContent = n ? String(n) : '';
        r.badge.hidden = n === 0;
        r.badge.title = n ? T.badge(n) : '';
    }

    /** 展开那一刻定下的顺序：已开启的在前（按酒馆原来的顺序），其余在后 */
    function freshOrder(state) {
        return [...state.books.filter(b => b.selected), ...state.books.filter(b => !b.selected)].map(b => b.name);
    }

    function makeRow(r, name) {
        const row = el('label', 'madeleine-wgp-row');
        row.dataset.name = name;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'madeleine-wgp-check';
        box.addEventListener('change', () => guard(write)(name, box.checked));
        const text = el('span', 'madeleine-wgp-row-name', name);
        row.append(box, text);
        return row;
    }

    function renderList(r, state) {
        if (!r.open) return;
        const names = state.books.map(b => b.name);
        const key = JSON.stringify(names);
        if (key !== r.listKey) {
            // 书的集合变了（改名、删除、导入）：原有的顺序保留，没了的去掉，新来的接在后面
            if (r.order) {
                const have = new Set(names);
                const kept = r.order.filter(n => have.has(n));
                const keptSet = new Set(kept);
                r.order = [...kept, ...names.filter(n => !keptSet.has(n))];
            } else {
                r.order = freshOrder(state);
            }
            r.listKey = key;
            r.list.replaceChildren(...r.order.map(n => makeRow(r, n)));
            stats.rebuilds++;
        }
        const selected = new Set(state.selected);
        for (const row of r.list.children) {
            const box = row.querySelector('input');
            const on = selected.has(row.dataset.name);
            if (box.checked !== on) box.checked = on;
            row.classList.toggle('is-checked', on);
        }
        applyFilter(r);
    }

    function applyFilter(r) {
        const q = r.input.value.trim().toLowerCase();
        let shown = 0;
        for (const row of r.list.children) {
            const hit = !q || row.dataset.name.toLowerCase().includes(q);
            row.hidden = !hit;
            if (hit) shown++;
        }
        r.clear.hidden = r.input.value === '';
        const total = r.list.childElementCount;
        r.note.textContent = total === 0 ? T.noBooks : (shown === 0 ? T.noMatch : '');
        r.note.hidden = r.note.textContent === '';
    }

    function render() {
        const r = run;
        if (!r) return;
        const state = readState(r.select);
        stats.renders++;
        renderTags(r, state);
        renderBadge(r, state);
        renderList(r, state);
    }

    // ---------- 展开与收起 ----------

    function expand() {
        const r = run;
        if (!r || r.open) return;
        r.open = true;
        r.order = null;
        r.listKey = null;
        r.panel.hidden = false;
        r.root.classList.add('is-open');
        r.changeBtn.textContent = T.collapse;
        r.changeBtn.setAttribute('aria-expanded', 'true');
        render();
        r.list.scrollTop = 0;
    }

    function collapse() {
        const r = run;
        if (!r || !r.open) return;
        r.open = false;
        r.order = null;
        r.listKey = null;
        r.input.value = '';
        r.panel.hidden = true;
        r.list.replaceChildren();
        r.root.classList.remove('is-open');
        r.changeBtn.textContent = T.change;
        r.changeBtn.setAttribute('aria-expanded', 'false');
    }

    // ---------- 搭起与撤掉 ----------

    function build(r) {
        const root = el('div', 'madeleine-wgp');
        const bar = el('div', 'madeleine-wgp-bar');
        const tags = el('div', 'madeleine-wgp-tags');
        const changeBtn = el('div', 'menu_button madeleine-wgp-change', T.change);
        changeBtn.setAttribute('aria-expanded', 'false');
        bar.append(tags, changeBtn);

        const panel = el('div', 'madeleine-wgp-panel');
        panel.hidden = true;
        const searchRow = el('div', 'madeleine-wgp-search');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'text_pole madeleine-wgp-input';
        input.placeholder = T.search;
        input.setAttribute('aria-label', T.search);
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('enterkeyhint', 'search');
        const clear = el('div', 'madeleine-wgp-clear');
        clear.append(el('i', 'fa-solid fa-xmark'));
        clear.hidden = true;
        searchRow.append(input, clear);
        const list = el('div', 'madeleine-wgp-list');
        list.setAttribute('role', 'group');
        list.setAttribute('aria-label', T.list);
        const note = el('div', 'madeleine-wgp-note');
        note.hidden = true;
        panel.append(searchRow, list, note);
        root.append(bar, panel);

        const badge = el('span', 'madeleine-wgp-badge');
        badge.hidden = true;
        badge.setAttribute('aria-hidden', 'true');

        Object.assign(r, { root, bar, tags, changeBtn, panel, input, clear, list, note, badge });
        asButton(changeBtn);
        asButton(clear, T.clear);

        const signal = r.abort.signal;
        changeBtn.addEventListener('click', guard((e) => {
            e.stopPropagation();
            if (r.open) collapse(); else expand();
        }), { signal });
        // 一本都没开时，整行都可点，等同「更改」（只负责展开）
        bar.addEventListener('click', guard(() => {
            if (bar.classList.contains('is-empty') && !r.open) expand();
        }), { signal });
        input.addEventListener('input', guard(() => applyFilter(r)), { signal });
        clear.addEventListener('click', guard(() => {
            input.value = '';
            applyFilter(r);
        }), { signal });
    }

    function start() {
        if (run) return;
        const select = document.getElementById(SELECT_ID);
        const host = select?.parentElement;
        if (!select || !host) return;
        const block = select.closest('#WIMultiSelector') || host;
        const r = run = {
            select, host, block, abort: new AbortController(),
            open: false, order: null, listKey: null, tagKey: null,
            mo: null, panelMo: null, toggle: null, onEvent: null,
        };
        build(r);
        host.append(r.root);
        block.classList.add(ON_CLASS);

        const icon = document.getElementById(ICON_ID);
        r.toggle = icon?.parentElement || null;
        if (r.toggle) {
            r.toggle.classList.add(ANCHOR_CLASS);
            r.toggle.append(r.badge);
        }

        const refresh = guard(render);
        const $ = window.jQuery;
        if (typeof $ === 'function') $(select).on(`change${NS}`, refresh);
        else select.addEventListener('change', refresh, { signal: r.abort.signal });

        // option 整批删掉重建（删除、导入、改名）不发 change
        r.mo = new MutationObserver(refresh);
        r.mo.observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['selected'] });

        // 世界书抽屉：打开时核对一遍，关上时收起列表
        const panel = document.getElementById(PANEL_ID);
        if (panel) {
            let wasOpen = !panel.classList.contains('closedDrawer');
            r.panelMo = new MutationObserver(guard(() => {
                const nowOpen = !panel.classList.contains('closedDrawer');
                if (nowOpen === wasOpen) return;
                wasOpen = nowOpen;
                if (nowOpen) render(); else collapse();
            }));
            r.panelMo.observe(panel, { attributes: true, attributeFilter: ['class'] });
        }

        try {
            const { eventSource, eventTypes } = ctx();
            if (eventSource && eventTypes?.WORLDINFO_SETTINGS_UPDATED) {
                r.onEvent = refresh;
                eventSource.on(eventTypes.WORLDINFO_SETTINGS_UPDATED, r.onEvent);
            }
        } catch (error) {
            console.warn(LOG, 'wi global picker: events unavailable', error);
        }
        render();
    }

    function stop() {
        const r = run;
        if (!r) return;
        collapse();
        run = null;
        r.abort.abort();
        r.mo?.disconnect();
        r.panelMo?.disconnect();
        const $ = window.jQuery;
        if (typeof $ === 'function') $(r.select).off(NS);
        try {
            const { eventSource, eventTypes } = ctx();
            if (r.onEvent && eventSource && eventTypes?.WORLDINFO_SETTINGS_UPDATED) {
                eventSource.removeListener(eventTypes.WORLDINFO_SETTINGS_UPDATED, r.onEvent);
            }
        } catch (error) {
            console.warn(LOG, 'wi global picker: events unavailable', error);
        }
        r.root.remove();
        r.badge.remove();
        r.block.classList.remove(ON_CLASS);
        if (r.block.getAttribute('class') === '') r.block.removeAttribute('class');
        if (r.toggle) {
            r.toggle.classList.remove(ANCHOR_CLASS);
            if (r.toggle.getAttribute('class') === '') r.toggle.removeAttribute('class');
        }
    }

    const toggleFeature = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'wi global picker: toggle switch failed', error);
        }
    };
    if (api.isOn('wiGlobalPicker')) toggleFeature(true);
    return toggleFeature;
}
