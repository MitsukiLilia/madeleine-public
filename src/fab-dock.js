// Madeleine · 第十七项：收纳悬浮按钮。
// 把多个插件的悬浮球合并成一颗收纳球，红点汇总。两层：
//
// 一、报到的插件（页面级公共登记处，谁先加载谁建，各家各自内联，不共享文件）：
//     const hub = (globalThis.__stFabDock ??= { v: 1, entries: new Map(), active: false });
//     hub.entries.set(id, { id, name, label, icon, dotColor, open, alert });
//     条目增删、alert 变化后派发 document 上的 'stfabdock:change'。
//     hub.active 只由本文件写：为真＝收纳球此刻在屏幕上，报到的插件不画自己的球；变化后派发 'stfabdock:active'。
//     别人交来的 icon 过一遍酒馆自带的 DOMPurify 才放进页面；name / label 只用 textContent。
//
// 二、没报到的悬浮球：用户在设置里点选加入。记录只有 { selector, name }。
//     藏：给目标加一个类（visibility:hidden + pointer-events:none，连同后代）；计算样式仍可见时再补行内 important，
//     原行内值先备份。不搬节点、不用 display:none。目标当前宽或高超过 200px（多半是它自己展开成了面板）时不藏，
//     用 ResizeObserver 等它缩回去。
//     现身：收纳球展开时全部手动目标恢复可见，在各自原位由用户亲手点；不替它们派发任何事件。
//     重建：只在有手动记录时对 body 开 childList+subtree 观察，300ms 节流，变动全在 #chat 里的直接跳过。
//
// 不替换、不包裹任何官方函数。收起扩展设置抽屉＝触发官方抽屉按钮自己的 click。
// 位置按屏幕比例存，只在用户拖完时写；窗口或可视区变化只重新摆放，不写设置。

const HUB_CHANGE = 'stfabdock:change';
const HUB_ACTIVE = 'stfabdock:active';
const ORDER = ['mnemosyne', 'orrery', 'sextant'];
/** 自家三颗球的节点：点选时不收（它们走报到） */
const OWN_FABS = '#mnemosyne-fab, #orrery-fab, #pd-toggle-btn';
/** 点选时落在这些地方一律不收 */
const NOT_FAB_ZONES = [
    '#chat', '#send_form', '#form_sheld', '#top-bar', '#top-settings-holder', '.drawer-content',
    '#left-nav-panel', '#right-nav-panel', '#movingDivs', '#options', '#extensionsMenu',
    'dialog', '[role="dialog"]', '.popup', '#toast-container',
    '[id^="madeleine"]', '[class*="madeleine-"]',
].join(', ');

const BALL = 44;
const EDGE = 8;
const DRAG_PX = 6;
const PICK_VOID_PX = 14;
const MAX_TARGET = 200;
const SYNC_MS = 300;
const HOLD_MS = 400;
const BUMP_MS = 650;
const RING_MS = 600;
const UNDO_MS = 5000;
const HINT_MS = 3500;
const DEFAULT_POS = { x: 1, y: 0.55 };

const HIDDEN_CLASS = 'madeleine-fd-hidden';

const T = {
    ball: '悬浮按钮收纳',
    status0: '当前未检测到可直接合并的按钮；其他插件的悬浮球可在下方手动添加。',
    status1: '当前仅 1 个悬浮按钮，满 2 个时自动合并。',
    statusOn: (n, m) => `当前已收纳 ${n} 个按钮${m > 0 ? `（含 ${m} 个手动添加）` : ''}。`,
    manualTitle: '手动收起其他悬浮球',
    manualHint: '未自动合并的悬浮球可点选加入。收起后平时隐藏，点开收纳球时会在它原本的位置现身（不参与红点汇总）。',
    pick: '点选页面上的悬浮球',
    picking: '请点击要收起的悬浮球',
    cancel: '取消',
    notFab: '这里不是悬浮球，请点悬浮在画面上的小按钮，或点取消退出',
    noSelector: '这颗悬浮球没有能稳定认出它的标记，收不了',
    already: '这颗悬浮球已经收过了',
    done: '已收起，点开收纳球时它会在原位置现身',
    undo: '撤销',
    remove: '移出',
    missing: '当前未显示',
    unnamed: (n, where) => `悬浮按钮 ${n}（${where}）`,
};

const ICON_BALL = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="7.5" cy="7.5" r="2.6" fill="currentColor"/><circle cx="16.5" cy="7.5" r="2.6" fill="currentColor"/><circle cx="7.5" cy="16.5" r="2.6" fill="currentColor"/><circle cx="16.5" cy="16.5" r="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const ICON_FALLBACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

/** 给测试看的计数（只增不减）和当前挂着的观察器、定时器数 */
export const fabDockStats = { bumps: 0, opens: 0, posWrites: 0, syncs: 0, observers: 0, timers: 0 };

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {{ onToggle: (on: boolean) => void, mountRow: (row: HTMLElement) => void }}
 */
export function initFabDock(api) {
    const { LOG } = api;
    const stats = fabDockStats;
    const hub = (globalThis.__stFabDock ??= { v: 1, entries: new Map(), active: false });

    /** 运行中的一套东西；开关关着时是 null */
    let run = null;
    /** 设置栏里本开关下面那几块（面板没挂上时是 null） */
    let ui = null;

    const guard = (fn) => (...args) => {
        try { return fn(...args); } catch (error) { console.warn(LOG, 'fab dock failed', error); }
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // ---------- 设置数据 ----------

    /** extension_settings.madeleine.fabDockData = { pos: {x,y}|null, manual: [{selector,name}] }（开关本身是布尔键 fabDock） */
    function data() {
        const s = api.settings();
        let d = s.fabDockData;
        if (!d || typeof d !== 'object' || Array.isArray(d)) d = s.fabDockData = {};
        if (!Array.isArray(d.manual)) d.manual = [];
        if (d.manual.some(m => !m || typeof m.selector !== 'string' || !m.selector)) {
            d.manual = d.manual.filter(m => m && typeof m.selector === 'string' && m.selector);
        }
        const p = d.pos;
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) d.pos = null;
        return d;
    }

    // ---------- 登记处 ----------

    /** 报到的条目，顺序固定：mnemosyne、orrery、sextant，其余按 id 字母序 */
    function entriesSorted() {
        const list = [];
        if (!(hub.entries instanceof Map)) return list;
        for (const [key, e] of hub.entries) {
            if (!e || typeof e !== 'object' || typeof e.open !== 'function') continue;
            const id = String(e.id ?? key ?? '').trim();
            if (!id) continue;
            list.push({ id, e });
        }
        const rank = (id) => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i; };
        list.sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return list;
    }

    function setActive(on) {
        if (hub.active === on) return;
        hub.active = on;
        document.dispatchEvent(new CustomEvent(HUB_ACTIVE));
    }

    function sanitizeIcon(icon) {
        if (typeof icon !== 'string' || !icon) return ICON_FALLBACK;
        const purify = globalThis.SillyTavern?.libs?.DOMPurify ?? globalThis.DOMPurify;
        if (!purify || typeof purify.sanitize !== 'function') return ICON_FALLBACK;
        const clean = purify.sanitize(icon, { USE_PROFILES: { svg: true } });
        return typeof clean === 'string' && clean.includes('<svg') ? clean : ICON_FALLBACK;
    }

    const safeColor = (c) => (typeof c === 'string' && CSS.supports('color', c) ? c : '');

    // ---------- 收纳球 ----------

    function ensureBall(r) {
        if (r.ball) return;
        const ball = el('div', 'madeleine-fd-ball');
        ball.id = 'madeleine-fabdock';
        ball.setAttribute('role', 'button');
        ball.tabIndex = 0;
        ball.title = T.ball;
        ball.setAttribute('aria-label', T.ball);
        ball.setAttribute('aria-expanded', 'false');
        const icon = el('span', 'madeleine-fd-ball-icon');
        icon.innerHTML = ICON_BALL; // 固定的 SVG 常量
        const dot = el('span', 'madeleine-fd-dot');
        dot.hidden = true;
        ball.append(icon, dot);

        const list = el('div', 'madeleine-fd-list');
        list.hidden = true;

        ball.addEventListener('pointerdown', guard((e) => {
            if (e.button > 0) return;
            const b = ball.getBoundingClientRect();
            r.drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, left: b.left, top: b.top, moved: false };
            try { ball.setPointerCapture(e.pointerId); } catch { /* 不支持就靠 move 事件 */ }
            // 不让浏览器把这次按下当成选字或拖图片的开始（底下正好是图片时原生拖放会以 pointercancel 打断拖动）
            e.preventDefault();
        }));
        ball.addEventListener('pointermove', guard((e) => {
            const d = r.drag;
            if (!d || d.id !== e.pointerId) return;
            const dx = e.clientX - d.sx; const dy = e.clientY - d.sy;
            if (!d.moved && Math.hypot(dx, dy) > DRAG_PX) { d.moved = true; collapse(r); }
            if (!d.moved) return;
            const W = window.innerWidth; const H = window.innerHeight;
            ball.style.left = `${clamp(d.left + dx, EDGE, W - BALL - EDGE)}px`;
            ball.style.top = `${clamp(d.top + dy, EDGE, H - BALL - EDGE)}px`;
        }));
        const endDrag = (toggleIfTap) => guard((e) => {
            const d = r.drag;
            if (!d || d.id !== e.pointerId) return;
            r.drag = null;
            if (d.moved) {
                // 用户拖完：唯一写位置的地方
                const b = ball.getBoundingClientRect();
                data().pos = { x: (b.left + BALL / 2) / window.innerWidth, y: (b.top + BALL / 2) / window.innerHeight };
                stats.posWrites++;
                api.save();
                place(r);
            } else if (toggleIfTap) {
                toggle(r);
            }
        });
        ball.addEventListener('pointerup', endDrag(true));
        ball.addEventListener('pointercancel', endDrag(false));
        ball.addEventListener('keydown', guard((e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(r); }
        }));

        list.addEventListener('click', guard((e) => {
            const item = e.target.closest?.('.madeleine-fd-item');
            if (item) openEntry(r, item.dataset.id);
        }));
        list.addEventListener('keydown', guard((e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const item = e.target.closest?.('.madeleine-fd-item');
            if (item) { e.preventDefault(); openEntry(r, item.dataset.id); }
        }));

        document.body.append(ball, list);
        r.ball = ball; r.dot = dot; r.list = list;
    }

    function removeBall(r) {
        collapse(r);
        r.drag = null;
        r.ball?.remove(); r.list?.remove();
        r.ball = null; r.dot = null; r.list = null;
    }

    /** 按存的比例摆到屏幕上（收回屏幕内、离边至少 8px）。只摆，不写设置。 */
    function place(r) {
        if (!r.ball || r.drag?.moved) return;
        const W = window.innerWidth; const H = window.innerHeight;
        const p = data().pos || DEFAULT_POS;
        const left = clamp(p.x * W - BALL / 2, EDGE, W - BALL - EDGE);
        const top = clamp(p.y * H - BALL / 2, EDGE, H - BALL - EDGE);
        r.ball.style.left = `${left}px`;
        r.ball.style.top = `${top}px`;
        if (r.expanded) placeList(r);
    }

    function placeList(r) {
        const b = r.ball.getBoundingClientRect();
        const W = window.innerWidth; const H = window.innerHeight;
        const up = b.top + BALL / 2 > H / 2;
        const labelLeft = b.left + BALL / 2 > W / 2;
        const list = r.list;
        list.dataset.dir = up ? 'up' : 'down';
        list.dataset.side = labelLeft ? 'left' : 'right';
        list.style.left = `${b.left}px`;
        // 只用 left / top：页面的 fixed 参照块高度不一定等于视口，bottom 和百分比不可信
        list.style.top = `${up ? b.top - 10 - list.offsetHeight : b.bottom + 10}px`;
    }

    function renderList(r) {
        const items = entriesSorted().map(({ id, e }) => {
            const item = el('div', 'madeleine-fd-item');
            item.dataset.id = id;
            item.setAttribute('role', 'button');
            item.tabIndex = 0;
            const label = String(e.label || e.name || id);
            const name = String(e.name || label);
            item.title = name;
            item.setAttribute('aria-label', name);
            const icon = el('span', 'madeleine-fd-item-icon');
            icon.innerHTML = sanitizeIcon(e.icon);
            const dot = el('span', 'madeleine-fd-item-dot');
            dot.hidden = e.alert !== true;
            const color = safeColor(e.dotColor);
            if (color) dot.style.backgroundColor = color;
            item.append(icon, dot, el('span', 'madeleine-fd-item-label', label));
            return item;
        });
        r.list.replaceChildren(...items);
    }

    /** 汇总点；某条目 alert 由假变真时跳一下 */
    function updateDots(r, entries) {
        let any = false; let rose = false;
        const next = new Map();
        for (const { id, e } of entries) {
            const on = e.alert === true;
            if (on) any = true;
            if (on && r.prevAlert.get(id) === false) rose = true;
            next.set(id, on);
        }
        r.prevAlert = next;
        if (!r.dot) return;
        r.dot.hidden = !any;
        if (rose && any) bump(r);
    }

    function bump(r) {
        stats.bumps++;
        const dot = r.dot;
        dot.classList.remove('madeleine-fd-bump');
        void dot.offsetWidth; // 连着两次时让动画重新开始
        dot.classList.add('madeleine-fd-bump');
        clearTimer(r, 'bumpTimer');
        setTimer(r, 'bumpTimer', () => r.dot?.classList.remove('madeleine-fd-bump'), BUMP_MS);
    }

    function setTimer(r, key, fn, ms) {
        stats.timers++;
        r[key] = setTimeout(guard(() => { r[key] = 0; stats.timers--; if (run === r) fn(); }), ms);
    }
    function clearTimer(r, key) {
        if (!r[key]) return;
        clearTimeout(r[key]); r[key] = 0; stats.timers--;
    }

    // ---------- 展开与收起 ----------

    function toggle(r) {
        if (r.expanded) collapse(r); else expand(r);
    }

    function expand(r) {
        if (r.expanded || !r.ball) return;
        r.expanded = true;
        r.hold = false;
        renderList(r);
        r.list.hidden = false;
        placeList(r);
        r.ball.setAttribute('aria-expanded', 'true');
        r.ball.classList.add('madeleine-fd-open');
        document.addEventListener('pointerdown', r.onDocDown, true);
        document.addEventListener('pointerup', r.onDocUp, true);
        document.addEventListener('pointercancel', r.onDocUp, true);
        // 手动收起的球在各自原位现身
        for (const st of r.targets.values()) {
            if (!st.el?.isConnected) continue;
            unhide(st);
            flashRing(r, st.el);
        }
    }

    function collapse(r) {
        if (!r.expanded) return;
        r.expanded = false;
        r.hold = false;
        clearTimer(r, 'holdTimer');
        document.removeEventListener('pointerdown', r.onDocDown, true);
        document.removeEventListener('pointerup', r.onDocUp, true);
        document.removeEventListener('pointercancel', r.onDocUp, true);
        if (r.list) r.list.hidden = true;
        r.ball?.setAttribute('aria-expanded', 'false');
        r.ball?.classList.remove('madeleine-fd-open');
        for (const ring of r.rings) ring.remove();
        r.rings.clear();
        syncManual(r);
    }

    function openEntry(r, id) {
        const hit = entriesSorted().find(x => x.id === id);
        collapse(r);
        if (!hit) return;
        stats.opens++;
        try { hit.e.open(); } catch (error) { console.warn(LOG, `fab dock: open ${id} failed`, error); }
    }

    function inRevealedTarget(r, node) {
        for (const st of r.targets.values()) {
            if (st.el && (st.el === node || st.el.contains(node))) return true;
        }
        return false;
    }

    function onDocDown(r, e) {
        const t = e.target;
        if (!(t instanceof Node)) return;
        if (r.ball?.contains(t) || r.list?.contains(t)) return;
        if (inRevealedTarget(r, t)) {
            // 指针按在现身的手动球上：不收起，等它自己的 pointerup / click 走完
            r.hold = true;
            clearTimer(r, 'holdTimer');
            return;
        }
        collapse(r);
    }

    function onDocUp(r) {
        if (!r.hold) return;
        r.hold = false;
        clearTimer(r, 'holdTimer');
        setTimer(r, 'holdTimer', () => collapse(r), HOLD_MS);
    }

    /** 现身时在目标外圈闪一下：自己的覆盖元素，不改对方样式 */
    function flashRing(r, target) {
        const b = target.getBoundingClientRect();
        if (!b.width || !b.height) return;
        const ring = el('div', 'madeleine-fd-ring');
        const pad = 5;
        ring.style.left = `${b.left - pad}px`;
        ring.style.top = `${b.top - pad}px`;
        ring.style.width = `${b.width + pad * 2}px`;
        ring.style.height = `${b.height + pad * 2}px`;
        const radius = getComputedStyle(target).borderRadius;
        ring.style.borderRadius = radius && radius !== '0px' ? `calc(${radius.split(' ')[0]} + ${pad}px)` : '12px';
        document.body.append(ring);
        r.rings.add(ring);
        stats.timers++;
        setTimeout(() => { stats.timers--; ring.remove(); r.rings.delete(ring); }, RING_MS);
    }

    // ---------- 手动收起的球：藏、还原、重建后重新藏 ----------

    function resolve(selector) {
        let found;
        try { found = document.querySelectorAll(selector); } catch { return null; }
        return found.length === 1 ? found[0] : null;
    }

    const oversized = (node) => {
        const b = node.getBoundingClientRect();
        return b.width > MAX_TARGET || b.height > MAX_TARGET;
    };

    function applyHide(st) {
        const node = st.el;
        node.classList.add(HIDDEN_CLASS);
        const cs = getComputedStyle(node);
        if (cs.visibility !== 'hidden' || cs.pointerEvents !== 'none') {
            // 对方的规则压过了类：补行内 important，原行内值留底
            if (!st.inline) {
                st.inline = ['visibility', 'pointer-events'].map(prop => ({
                    prop, value: node.style.getPropertyValue(prop), priority: node.style.getPropertyPriority(prop),
                }));
            }
            node.style.setProperty('visibility', 'hidden', 'important');
            node.style.setProperty('pointer-events', 'none', 'important');
        }
        st.hidden = true;
    }

    function unhide(st) {
        const node = st.el;
        if (!node) return;
        node.classList.remove(HIDDEN_CLASS);
        if (st.inline) {
            for (const { prop, value, priority } of st.inline) {
                if (value) node.style.setProperty(prop, value, priority);
                else node.style.removeProperty(prop);
            }
            st.inline = null;
        }
        st.hidden = false;
    }

    function watchSize(r, st) {
        if (st.ro || typeof ResizeObserver !== 'function') return;
        st.ro = new ResizeObserver(() => scheduleSync(r));
        st.ro.observe(st.el);
        stats.observers++;
    }
    function unwatchSize(st) {
        if (!st.ro) return;
        st.ro.disconnect(); st.ro = null;
        stats.observers--;
    }

    function dropTarget(st) {
        unwatchSize(st);
        if (st.el) unhide(st);
        st.el = null;
    }

    /** 让每条手动记录对上页面现状：目标换了节点就重新认；该藏的藏，展开中或它自己变成面板时不藏 */
    function syncManual(r) {
        stats.syncs++;
        const records = data().manual;
        const keep = new Set(records.map(m => m.selector));
        for (const [selector, st] of r.targets) {
            if (!keep.has(selector)) { dropTarget(st); r.targets.delete(selector); }
        }
        for (const { selector } of records) {
            let st = r.targets.get(selector);
            if (!st) { st = { el: null, inline: null, hidden: false, ro: null }; r.targets.set(selector, st); }
            // 被藏着的目标带着本扩展的类，不影响选择器命中（选择器生成时排除了 madeleine- 开头的类）
            const node = resolve(selector);
            if (node !== st.el) { dropTarget(st); st.el = node; }
            if (!node) continue;
            if (r.expanded) { unhide(st); unwatchSize(st); continue; }
            if (oversized(node)) { unhide(st); watchSize(r, st); continue; }
            unwatchSize(st);
            applyHide(st);
        }
        // 没有手动记录时不开观察器
        if (records.length > 0 && !r.mo) {
            r.mo = new MutationObserver(guard((muts) => onBodyMutations(r, muts)));
            r.mo.observe(document.body, { childList: true, subtree: true });
            stats.observers++;
        } else if (records.length === 0 && r.mo) {
            r.mo.disconnect(); r.mo = null;
            stats.observers--;
            clearTimer(r, 'syncTimer');
        }
    }

    /** 本文件自己往 body 上挂的节点（被藏的目标也带 madeleine-fd- 开头的类，不能算进来） */
    const isOurs = (node) => node.nodeType !== 1 || /(^|\s)madeleine-fd-(ball|list|bar|ring)(\s|$)/.test(typeof node.className === 'string' ? node.className : '');

    function onBodyMutations(r, muts) {
        const chat = document.getElementById('chat');
        let relevant = false;
        for (const m of muts) {
            if (chat && chat.contains(m.target)) continue;
            if ([...m.addedNodes, ...m.removedNodes].every(isOurs)) continue;
            if (m.target.nodeType === 1 && m.target.closest?.('.madeleine-fd-ball, .madeleine-fd-list, .madeleine-fd-bar, .madeleine-fd-extra')) continue;
            relevant = true;
            break;
        }
        if (relevant) scheduleSync(r);
    }

    function scheduleSync(r) {
        if (run !== r || r.syncTimer) return;
        setTimer(r, 'syncTimer', () => { syncManual(r); renderSettings(); }, SYNC_MS);
    }

    // ---------- 点选 ----------

    function isReported(node) {
        if (node.closest(OWN_FABS)) return true;
        const ids = entriesSorted().map(x => x.id.toLowerCase()).filter(id => id.length >= 3);
        if (!ids.length) return false;
        for (let n = node; n && n !== document.body; n = n.parentElement) {
            const mark = `${n.id || ''} ${typeof n.className === 'string' ? n.className : ''}`.toLowerCase();
            if (ids.some(id => mark.includes(id))) return true;
        }
        return false;
    }

    /** 从点到的元素往上，取 position 为 fixed / absolute、宽高都不超过 200px 的最外层那个 */
    function pickTarget(hit) {
        let target = null;
        for (let n = hit; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
            const pos = getComputedStyle(n).position;
            if (pos !== 'fixed' && pos !== 'absolute') continue;
            const b = n.getBoundingClientRect();
            if (b.width > 0 && b.height > 0 && b.width <= MAX_TARGET && b.height <= MAX_TARGET) target = n;
        }
        return target;
    }

    function makeSelector(node) {
        const unique = (sel) => {
            try { const found = document.querySelectorAll(sel); return found.length === 1 && found[0] === node; } catch { return false; }
        };
        if (node.id) {
            const sel = `#${CSS.escape(node.id)}`;
            if (unique(sel)) return sel;
        }
        const classes = [...node.classList].filter(c => !c.startsWith('madeleine-'));
        if (classes.length) {
            const sel = node.localName + classes.map(c => `.${CSS.escape(c)}`).join('');
            if (unique(sel)) return sel;
        }
        const parts = [];
        let n = node;
        while (n && n !== document.body && n.parentElement) {
            if (n !== node && n.id) {
                const sel = `#${CSS.escape(n.id)}`;
                let count = 0;
                try { count = document.querySelectorAll(sel).length; } catch { count = 0; }
                if (count === 1) { parts.unshift(sel); n = null; break; }
            }
            const tag = n.localName;
            const same = [...n.parentElement.children].filter(c => c.localName === tag);
            parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag);
            n = n.parentElement;
        }
        if (n === document.body) parts.unshift('body');
        const sel = parts.join(' > ');
        return sel && unique(sel) ? sel : null;
    }

    function nameFor(node, manual) {
        const given = (node.getAttribute('aria-label') || node.getAttribute('title') || node.id || '').trim();
        if (given) return given.slice(0, 40);
        const b = node.getBoundingClientRect();
        const where = (b.top + b.height / 2 < window.innerHeight / 2 ? '上' : '下');
        const side = (b.left + b.width / 2 < window.innerWidth / 2 ? '左' : '右');
        const used = new Set(manual.map(m => /^悬浮按钮 (\d+)（/.exec(m.name || '')?.[1]).filter(Boolean).map(Number));
        let i = 1;
        while (used.has(i)) i++;
        return T.unnamed(i, side + where);
    }

    function makeBar(text, buttonText, onButton, extraClass) {
        const bar = el('div', `madeleine-fd-bar${extraClass ? ` ${extraClass}` : ''}`);
        bar.setAttribute('role', 'status');
        const body = el('div', 'madeleine-fd-bar-body');
        const main = el('span', 'madeleine-fd-bar-text', text);
        const hint = el('span', 'madeleine-fd-bar-hint');
        hint.hidden = true;
        body.append(main, hint);
        const btn = el('div', 'madeleine-fd-bar-btn', buttonText);
        btn.setAttribute('role', 'button');
        btn.tabIndex = 0;
        const act = guard((e) => { e.preventDefault(); onButton(); });
        btn.addEventListener('click', act);
        btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') act(e); });
        bar.append(body, btn);
        document.body.append(bar);
        return { bar, hint };
    }

    const PICK_EVENTS = ['pointerdown', 'pointerup', 'pointercancel', 'click', 'dblclick', 'auxclick', 'contextmenu', 'mousedown', 'mouseup', 'touchstart', 'touchend'];

    function startPick(r) {
        if (r.pick) return;
        dropTail(r);
        collapse(r);
        closeUndo(r);
        // 自动收起扩展设置抽屉：触发官方抽屉按钮自己的点击
        try {
            if (document.getElementById('rm_extensions_block')?.classList.contains('openDrawer')) {
                const toggleBtn = document.querySelector('#extensions-settings-button .drawer-toggle');
                const $ = window.jQuery;
                if (toggleBtn && typeof $ === 'function') $(toggleBtn).trigger('click');
                else toggleBtn?.click();
            }
        } catch (error) {
            console.warn(LOG, 'fab dock: could not close the extensions drawer', error);
        }
        const pick = { down: null, bar: null, hint: null, handler: null };
        const made = makeBar(T.picking, T.cancel, () => endPick(r), 'madeleine-fd-picking');
        pick.bar = made.bar; pick.hint = made.hint;
        pick.handler = guard((e) => onPickEvent(r, e));
        for (const type of PICK_EVENTS) window.addEventListener(type, pick.handler, { capture: true, passive: false });
        r.pick = pick;
    }

    /**
     * @param {object} r
     * @param {boolean} [swallowTail] 刚点中目标时为真：这一下的 mouseup / click 还在路上，继续拦一小会儿，免得落到原按钮上
     */
    function endPick(r, swallowTail = false) {
        const pick = r.pick;
        if (!pick) return;
        r.pick = null;
        clearTimer(r, 'hintTimer');
        pick.bar.remove();
        const detach = () => { for (const type of PICK_EVENTS) window.removeEventListener(type, pick.handler, { capture: true }); };
        if (!swallowTail) { detach(); return; }
        dropTail(r);
        r.tail = detach;
        setTimer(r, 'tailTimer', () => dropTail(r), HOLD_MS);
    }

    function dropTail(r) {
        clearTimer(r, 'tailTimer');
        r.tail?.();
        r.tail = null;
    }

    function pickHint(r, text) {
        const pick = r.pick;
        if (!pick) return;
        pick.hint.textContent = text;
        pick.hint.hidden = false;
        clearTimer(r, 'hintTimer');
        setTimer(r, 'hintTimer', () => { if (r.pick === pick) pick.hint.hidden = true; }, HINT_MS);
    }

    function onPickEvent(r, e) {
        const pick = r.pick;
        if (!pick) {
            // 点选刚结束的尾巴：只拦，不再认目标
            if (e.cancelable) e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        const t = e.target;
        if (t instanceof Node && pick.bar.contains(t)) return; // 提示条自己的［取消］照常
        // 捕获阶段拦下：不触发原按钮
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === 'pointerdown') {
            pick.down = { id: e.pointerId, x: e.clientX, y: e.clientY, target: t };
        } else if (e.type === 'pointercancel') {
            pick.down = null;
        } else if (e.type === 'pointerup') {
            const d = pick.down;
            pick.down = null;
            if (!d || d.id !== e.pointerId) return;
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > PICK_VOID_PX) return; // 位移太大：这一次作废
            choose(r, d.target);
        }
    }

    function choose(r, hit) {
        if (!(hit instanceof Element)) { pickHint(r, T.notFab); return; }
        if (hit.closest(NOT_FAB_ZONES) || isReported(hit)) { pickHint(r, T.notFab); return; }
        const target = pickTarget(hit);
        if (!target || target.closest(NOT_FAB_ZONES) || isReported(target)) { pickHint(r, T.notFab); return; }
        const selector = makeSelector(target);
        if (!selector) { pickHint(r, T.noSelector); return; }
        const d = data();
        if (d.manual.some(m => m.selector === selector)) { pickHint(r, T.already); return; }
        const record = { selector, name: nameFor(target, d.manual) };
        d.manual.push(record);
        api.save();
        endPick(r, true);
        refresh(r);
        showUndo(r, record);
    }

    function showUndo(r, record) {
        closeUndo(r);
        const made = makeBar(T.done, T.undo, () => { closeUndo(r); removeManual(record.selector); }, 'madeleine-fd-toast');
        r.undoBar = made.bar;
        setTimer(r, 'undoTimer', () => closeUndo(r), UNDO_MS);
    }

    function closeUndo(r) {
        clearTimer(r, 'undoTimer');
        r.undoBar?.remove();
        r.undoBar = null;
    }

    /** 移出一条手动记录（开关关着时也能用：那时没有东西要还原，只删记录） */
    function removeManual(selector) {
        const d = data();
        const before = d.manual.length;
        d.manual = d.manual.filter(m => m.selector !== selector);
        if (d.manual.length === before) return;
        api.save();
        if (run) refresh(run); else renderSettings();
    }

    // ---------- 总的一遍 ----------

    function refresh(r) {
        if (run !== r) return;
        const entries = entriesSorted();
        const manual = data().manual;
        const show = entries.length >= 2 || manual.length >= 1;
        if (show) {
            ensureBall(r);
            place(r);
        } else {
            removeBall(r);
        }
        setActive(show);
        if (r.ball && r.expanded) { renderList(r); placeList(r); }
        updateDots(r, entries);
        syncManual(r);
        renderSettings();
    }

    function start() {
        if (run) return;
        const r = {
            ball: null, dot: null, list: null, drag: null, expanded: false, hold: false,
            prevAlert: new Map(), targets: new Map(), rings: new Set(), mo: null,
            pick: null, tail: null, undoBar: null,
            bumpTimer: 0, holdTimer: 0, syncTimer: 0, hintTimer: 0, undoTimer: 0, tailTimer: 0,
            onChange: null, onResize: null, onDocDown: null, onDocUp: null,
        };
        run = r;
        r.onChange = guard(() => refresh(r));
        r.onResize = guard(() => place(r));
        r.onDocDown = guard((e) => onDocDown(r, e));
        r.onDocUp = guard(() => onDocUp(r));
        document.addEventListener(HUB_CHANGE, r.onChange);
        window.addEventListener('resize', r.onResize);
        window.visualViewport?.addEventListener('resize', r.onResize);
        refresh(r);
    }

    function stop() {
        const r = run;
        if (!r) return;
        endPick(r);
        dropTail(r);
        closeUndo(r);
        removeBall(r);
        for (const key of ['bumpTimer', 'holdTimer', 'syncTimer', 'hintTimer', 'undoTimer']) clearTimer(r, key);
        for (const st of r.targets.values()) dropTarget(st);
        r.targets.clear();
        if (r.mo) { r.mo.disconnect(); r.mo = null; stats.observers--; }
        document.removeEventListener(HUB_CHANGE, r.onChange);
        window.removeEventListener('resize', r.onResize);
        window.visualViewport?.removeEventListener('resize', r.onResize);
        run = null;
        setActive(false);
        renderSettings();
    }

    // ---------- 设置栏：状态行、手动添加 ----------

    function mountRow(row) {
        const extra = el('div', 'madeleine-fd-extra');
        const status = el('small', 'madeleine-fd-note madeleine-fd-status');
        const manual = el('div', 'madeleine-fd-manual');
        const pickBtn = el('div', 'menu_button menu_button_icon madeleine-fd-pick');
        pickBtn.setAttribute('role', 'button');
        pickBtn.tabIndex = 0;
        const plus = el('span', 'madeleine-fd-pick-icon');
        plus.innerHTML = ICON_PLUS; // 固定的 SVG 常量
        pickBtn.append(plus, el('span', '', T.pick));
        const onPick = guard((e) => {
            e.preventDefault();
            if (run) startPick(run);
        });
        pickBtn.addEventListener('click', onPick);
        pickBtn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onPick(e); });
        const list = el('div', 'madeleine-fd-manual-list');
        list.addEventListener('click', guard((e) => {
            const btn = e.target.closest?.('.madeleine-fd-remove');
            if (btn) removeManual(btn.dataset.selector);
        }));
        manual.append(
            el('div', 'madeleine-fd-manual-title', T.manualTitle),
            el('small', 'madeleine-fd-note madeleine-fd-manual-hint', T.manualHint),
            pickBtn, list,
        );
        extra.append(status, manual);
        row.append(extra);
        ui = { status, pickBtn, list };
        renderSettings();
    }

    function renderSettings() {
        if (!ui) return;
        const manual = data().manual;
        const on = !!run;
        let text = '';
        if (on) {
            const n = entriesSorted().length;
            if (run.ball) text = T.statusOn(n + manual.length, manual.length);
            else text = n === 1 ? T.status1 : T.status0;
        }
        if (ui.status.textContent !== text) ui.status.textContent = text;
        ui.status.hidden = !text;
        ui.pickBtn.classList.toggle('disabled', !on);
        ui.pickBtn.setAttribute('aria-disabled', on ? 'false' : 'true');
        const sig = JSON.stringify(manual.map(m => [m.selector, m.name, on && !resolve(m.selector)]));
        if (ui.list.dataset.sig === sig) return;
        ui.list.dataset.sig = sig;
        ui.list.replaceChildren(...manual.map((m) => {
            const item = el('div', 'madeleine-fd-manual-item');
            item.dataset.selector = m.selector;
            const name = el('span', 'madeleine-fd-manual-name', m.name || m.selector);
            name.title = m.selector;
            item.append(name);
            if (on && !resolve(m.selector)) item.append(el('small', 'madeleine-fd-missing', T.missing));
            const btn = el('div', 'menu_button madeleine-fd-remove', T.remove);
            btn.setAttribute('role', 'button');
            btn.tabIndex = 0;
            btn.dataset.selector = m.selector;
            item.append(btn);
            return item;
        }));
    }

    const onToggle = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'fab dock: toggle switch failed', error);
        }
    };
    if (api.isOn('fabDock')) onToggle(true);
    return { onToggle, mountRow };
}
