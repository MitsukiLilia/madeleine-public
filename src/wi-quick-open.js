// Madeleine · 第十二项：世界书条目点开更快。
// 官方的条目展开走 jQuery 的滑动动画（约 0.4 秒，逐帧改高度并读计算样式）。
// 这里在捕获阶段接住条目列表里「展开箭头」上的真实点击，不让它走到官方那个带动画的处理，
// 自己做官方处理里除动画以外的那几步：切换箭头的类名、发出官方的 inline-drawer-toggle 事件、切换内容区的显示。
// 官方「点开才创建编辑区、收起约一秒后销毁」是挂在 inline-drawer-toggle 事件上的，事件照发，所以照常发生。
//
// 另外：展开着、又滚出屏幕很远的条目暂缓排版（见下面那一节），压住「开着的条目越多，下一条越慢」。
//
// 不替换、不包裹任何官方函数；监听只挂在条目列表容器上（列表整本重建时容器本身不换，所以一直有效）。
// 关掉开关：摘掉监听、观察器、淡入和暂缓用的类名与内联属性，之后的点击完全走官方原路；已经展开的条目保持展开，官方能正常收起。

const LIST_ID = 'world_popup_entries_list';
const FADE_CLASS = 'madeleine-wi-fade';
const FADE_MS = 90;

/** 给测试看的计数（只增不减） */
export const wiQuickOpenStats = { opened: 0, closed: 0, passed: 0, rests: 0, wakes: 0 };

/** 给测试用：把「滚出屏幕的已展开条目暂缓排版」单独关掉（量对照用）；改了之后要把开关关一次再开才生效 */
export const wiQuickOpenOptions = { defer: true };
const REST_CLASS = 'madeleine-wi-rest';
const REST_VAR = '--madeleine-wi-h';
const REST_QUIET_MS = 400;   // 列表里最后一次展开或收起之后，安静这么久才量高度
const REST_TICK_MS = 200;

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initWiQuickOpen(api) {
    const { LOG } = api;
    const stats = wiQuickOpenStats;

    /** 运行中的一套东西；关着时是 null */
    let run = null;
    /** 官方 utils.js 里的 resetScrollHeight（不支持 field-sizing 的浏览器要用它给自适应高度的文本框定高） */
    let resetScrollHeight = null;
    let utilsAsked = false;

    function askUtils() {
        if (utilsAsked) return;
        utilsAsked = true;
        import('/scripts/utils.js')
            .then((m) => { if (typeof m.resetScrollHeight === 'function') resetScrollHeight = m.resetScrollHeight; })
            .catch(error => console.warn(LOG, 'wi quick open: utils unavailable', error));
    }

    const fieldSizing = () => {
        try { return CSS.supports('field-sizing', 'content'); } catch { return false; }
    };

    function stripFade(content) {
        content.classList.remove(FADE_CLASS);
        if (content.getAttribute('class') === '') content.removeAttribute('class');
    }

    /** 和官方点击处理同样的几步，只是不走滑动动画 */
    function toggle(drawer, icon, content) {
        const expand = getComputedStyle(content).display === 'none';
        // 1. 箭头（和官方一样是两组类名对调）
        for (const name of ['down', 'up', 'fa-circle-chevron-down', 'fa-circle-chevron-up']) icon.classList.toggle(name);
        // 2. 通知官方：条目的编辑区在这个事件里创建，收起后的延迟销毁也在这个事件里计时
        drawer.dispatchEvent(new CustomEvent('inline-drawer-toggle', { bubbles: true }));
        // 3. 显示或隐藏（和 jQuery 的 show／hide 同样的结果：显示时去掉内联的 none，仍被样式表藏着才写 block）
        if (expand) {
            content.style.display = '';
            if (getComputedStyle(content).display === 'none') content.style.display = 'block';
            content.classList.add(FADE_CLASS);
            const r = run;
            const done = () => { stripFade(content); r?.fading.delete(content); };
            r?.fading.add(content);
            content.addEventListener('animationend', done, { once: true });
            setTimeout(done, FADE_MS + 120);
            stats.opened++;
        } else {
            stripFade(content);
            content.style.display = 'none';
            stats.closed++;
        }
        // 4. 官方在不支持 field-sizing 的浏览器上，展开后要给自适应高度的文本框定一次高
        if (!fieldSizing() && resetScrollHeight) {
            for (const textarea of content.querySelectorAll('textarea.autoSetHeight')) {
                try { resetScrollHeight(textarea); } catch { /* 定不了高不影响展开 */ }
            }
        }
    }

    function onClick(e) {
        const r = run;
        if (!r || !e.isTrusted || e.button > 0) return;       // 脚本触发的点击（官方有一处自己触发）走官方原路
        const target = e.target;
        if (!(target instanceof Element)) return;
        const handle = target.closest('.inline-drawer-toggle');
        if (!handle || !r.list.contains(handle)) return;
        if (target.classList.contains('text_pole')) return;    // 官方同样不处理点在输入框上的情况
        // 标题行里的可交互控件不拦（官方的展开箭头本身只是一个图标；这里是防别的布局把控件放进了可点区域）
        const control = target.closest('input, textarea, select, button, a[href], label, [contenteditable="true"], .menu_button');
        if (control && handle.contains(control) && control !== handle) return;
        const drawer = handle.closest('.inline-drawer');
        if (!drawer || !r.list.contains(drawer)) return;
        const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
        const content = drawer.querySelector(':scope > .inline-drawer-content');
        if (!icon || !content) return;
        // 官方的滑动动画正走到一半（刚打开开关时可能遇到）：这一下交还官方
        if (content.style.height !== '' || (!fieldSizing() && !resetScrollHeight)) { stats.passed++; return; }
        e.stopPropagation();
        try {
            toggle(drawer, icon, content);
        } catch (error) {
            console.warn(LOG, 'wi quick open: toggle failed', error);
        }
    }

    // ---------- 滚出屏幕的已展开条目暂缓排版 ----------
    // 开着的条目每多一条，下一条点开就慢几毫秒（每次点开，浏览器都要把所有展开着的编辑区重新算一遍样式）。
    // 和「长聊天提速」同一个办法：展开着、又离屏幕远的条目，记下它此刻的真实高度当占位，让浏览器暂时跳过它里面的排版；
    // 滑到附近之前摘掉。里面有焦点的、有打开的下拉层的条目不进入；它被展开或收起（比如官方的「全部收起」）时立刻摘掉。

    function stripRest(entry) {
        entry.classList.remove(REST_CLASS);
        entry.style.removeProperty(REST_VAR);
        if (entry.getAttribute('style') === '') entry.removeAttribute('style');
    }

    function canRest(entry) {
        const content = entry.querySelector('.inline-drawer > .inline-drawer-content');
        if (!content || getComputedStyle(content).display === 'none') return false;   // 只管展开着的
        if (entry.contains(document.activeElement)) return false;                       // 里面有焦点
        if (entry.querySelector('.select2-container--open, [aria-expanded="true"]')) return false; // 有打开的下拉层
        return true;
    }

    /** 这一条内容盒的高度（占位高度管的是内容盒） */
    function contentHeight(entry) {
        const cs = getComputedStyle(entry);
        let h = parseFloat(cs.height);
        if (!(h > 0)) return 0;
        if (cs.boxSizing === 'border-box') {
            h -= (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
                + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        }
        return h > 0 ? h : 0;
    }

    /** 先读后写：量这一批条目的高度，再给它们加上占位 */
    function restBatch(candidates) {
        const r = run;
        if (!r || !r.defer) return;
        const measured = [];
        for (const entry of candidates) {
            if (!entry.isConnected || entry.parentElement !== r.list) continue;
            if (r.defer.near.get(entry) !== false || entry.classList.contains(REST_CLASS) || !canRest(entry)) continue;
            const h = contentHeight(entry);
            if (h > 0) measured.push([entry, h]);
        }
        for (const [entry, h] of measured) {
            entry.style.setProperty(REST_VAR, `${h}px`);
            entry.classList.add(REST_CLASS);
            stats.rests++;
        }
    }

    /**
     * 排进「待暂缓」。不马上量：官方在编辑区建好之后还会给里面的文本框定一次高（条目会再高几十像素），
     * 「全部展开」几十条时这些定高要排队一两秒才做完。所以等列表里最后一次展开或收起过去一小会儿再量；
     * 只是滚动的话不用等这么久，按固定的间隔查。
     */
    function queueRest(entry) {
        const r = run;
        if (!r || !r.defer) return;
        r.defer.pending.add(entry);
        if (!r.defer.timer) r.defer.timer = setTimeout(restTick, REST_TICK_MS);
    }

    function restTick() {
        const r = run;
        if (!r || !r.defer) return;
        r.defer.timer = 0;
        if (!r.defer.pending.size) return;
        if (performance.now() - r.defer.toggledAt < REST_QUIET_MS) {
            r.defer.timer = setTimeout(restTick, REST_TICK_MS);
            return;
        }
        const batch = [...r.defer.pending];
        r.defer.pending.clear();
        try { restBatch(batch); } catch (error) { console.warn(LOG, 'wi quick open: rest failed', error); }
    }

    function onDeferIntersect(entries) {
        const r = run;
        if (!r || !r.defer) return;
        for (const e of entries) {
            const entry = e.target;
            r.defer.near.set(entry, e.isIntersecting);
            if (e.isIntersecting) {
                r.defer.pending.delete(entry);
                if (entry.classList.contains(REST_CLASS)) { stripRest(entry); stats.wakes++; }
            } else {
                queueRest(entry);
            }
        }
    }

    /** 条目被展开或收起了（官方的「全部展开／全部收起」不经过点击）：占位高度作废，摘掉；仍然离得远又展开着的，稍后重新量 */
    function onDrawerToggle(e) {
        const r = run;
        if (!r || !r.defer || !(e.target instanceof Element)) return;
        r.defer.toggledAt = performance.now();
        const entry = e.target.closest('.world_entry');
        if (!entry || entry.parentElement !== r.list) return;
        if (entry.classList.contains(REST_CLASS)) { stripRest(entry); stats.wakes++; }
        if (r.defer.near.get(entry) === false) queueRest(entry);
    }

    function startDefer(r) {
        const panel = document.getElementById('WorldInfo');
        const ok = typeof IntersectionObserver === 'function' && typeof CSS !== 'undefined'
            && CSS.supports?.('content-visibility', 'auto') === true && CSS.supports?.('contain-intrinsic-height', '1px') === true;
        if (!panel || !ok) return;
        const margin = Math.ceil(1.5 * (window.innerHeight || 900));
        const guard = (fn) => (...args) => { try { fn(...args); } catch (error) { console.warn(LOG, 'wi quick open: defer failed', error); } };
        const io = new IntersectionObserver(guard(onDeferIntersect), { root: panel, rootMargin: `${margin}px 0px ${margin}px 0px`, threshold: 0 });
        // 条目列表翻页、过滤、整本重载时子节点全部换新：跟着登记和注销
        const mo = new MutationObserver(guard((records) => {
            for (const rec of records) {
                for (const node of rec.removedNodes) if (node instanceof HTMLElement) { io.unobserve(node); stripRest(node); }
                for (const node of rec.addedNodes) if (node instanceof HTMLElement && node.classList.contains('world_entry')) io.observe(node);
            }
        }));
        mo.observe(r.list, { childList: true });
        for (const node of r.list.children) if (node.classList.contains('world_entry')) io.observe(node);
        r.defer = { io, mo, near: new WeakMap(), pending: new Set(), timer: 0, toggledAt: performance.now() };
        r.list.addEventListener('inline-drawer-toggle', guard(onDrawerToggle), { signal: r.abort.signal });
        // 焦点进了一个暂缓中的条目（页面内查找、Tab 键）：摘掉
        r.list.addEventListener('focusin', guard((e) => {
            const entry = e.target instanceof Element ? e.target.closest('.world_entry') : null;
            if (entry && entry.classList.contains(REST_CLASS)) { stripRest(entry); stats.wakes++; }
        }), { signal: r.abort.signal });
    }

    function stopDefer(r) {
        if (!r.defer) return;
        r.defer.io.disconnect();
        r.defer.mo.disconnect();
        clearTimeout(r.defer.timer);
        for (const node of r.list.querySelectorAll(`.${REST_CLASS}`)) stripRest(node);
        r.defer = null;
    }

    function start() {
        if (run) return;
        const list = document.getElementById(LIST_ID);
        if (!list) return;
        if (!fieldSizing()) askUtils();
        const abort = new AbortController();
        run = { list, abort, fading: new Set(), defer: null };
        list.addEventListener('click', onClick, { capture: true, signal: abort.signal });
        if (wiQuickOpenOptions.defer) startDefer(run);
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        r.abort.abort();
        stopDefer(r);
        for (const content of r.fading) stripFade(content);
        for (const content of r.list.querySelectorAll(`.${FADE_CLASS}`)) stripFade(content);
    }

    const toggleFeature = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'wi quick open: toggle switch failed', error);
        }
    };
    if (api.isOn('wiQuickOpen')) toggleFeature(true);
    return toggleFeature;
}
