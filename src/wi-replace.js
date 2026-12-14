// Madeleine · 第十三项：世界书查找替换。
// 在世界书编辑器的条目列表上方加一条可收起的窄栏：查找、预览命中、整本替换、撤销一次。
//
// 数据怎么取和存（都用官方导出的函数，不自己发请求）：
//   取：loadWorldInfo(书名)。官方把每本书放在一个「取出即复制」的缓存里，编辑器每改一个字段就立刻更新缓存，
//       所以这里取到的是含最新手动修改的一份独立副本。
//   改：只改副本。每改一个字段同时调 setWIOriginalDataValue，把同一个值写进官方为「从角色卡导入的书」保留的原始数据层。
//   存：saveWorldInfo(书名, 副本, true)，立即落盘并更新缓存。
//   同步界面：编辑器手里还握着它自己那份旧数据（每个输入框的处理函数都闭包着它），只改表单值是不够的——
//       用户之后在任何一条里打一个字，编辑器就会把整份旧数据存回去。所以这里调官方的 showWorldEditor(书名)
//       让编辑器重新从缓存取数据、重画列表，然后把页码、之前展开着的条目、滚动位置放回去。
//       它不经过选书下拉的 change，所以上方搜索框里的字和过滤保持原样。
//
// 匹配是纯文本：查找词按字面量转义，替换词用函数返回，不解释正则，也不解释 $1、$& 这类写法。
// 不替换、不包裹任何官方函数。关掉开关：栏和监听全部撤掉，撤销缓存一并丢弃。

const LIST_ID = 'world_popup_entries_list';
const SELECT_ID = 'world_editor_select';
const PANEL_ID = 'WorldInfo';
const BAR_ID = 'madeleine_wi_replace';
const PREVIEW_FIRST = 5;
const PREVIEW_MAX = 50;
const CONTEXT = 12;
const NAME_MAX = 18;

const T = {
    title: '本书查找与替换',
    undoable: '可撤销',
    find: '查找',
    replaceWith: '替换为',
    caseSensitive: '区分大小写',
    scope: '范围',
    scopeContent: '正文',
    scopeComment: '条目名称',
    scopeKeys: '关键词（主、次）',
    note: '作用于整本世界书，不受当前页和上方搜索框影响。',
    doFind: '查找',
    doReplace: '整本替换',
    doReplaceN: (n) => `整本替换（${n} 处）`,
    hits: (x, y) => `命中 ${x} 个条目、${y} 处`,
    noHits: '没有命中',
    more: (n) => `展开其余 ${n} 处`,
    rest: (n) => `另有 ${n} 处未列出`,
    tagContent: '正文',
    tagComment: '名称',
    tagKeys: '关键词',
    confirmTitle: '确认整本替换？',
    confirmBook: (name) => `世界书：${name}`,
    confirmWhat: (a, b) => `将「${a}」替换为「${b}」`,
    confirmDelete: (a) => `将「${a}」替换为空，将直接删除匹配内容`,
    confirmScope: (scopes, x, y) => `范围：${scopes}；共涉及 ${x} 个条目、${y} 处`,
    confirmWarn: '将修改整本世界书，包含未翻到的其他页，以及当前被搜索框过滤掉的条目。',
    confirmOk: '确认整本替换',
    cancel: '取消',
    done: (x, y) => `已改 ${x} 条 ${y} 处`,
    doneDiffers: (x, y) => `实际替换了 ${x} 条 ${y} 处（世界书在确认前后有变化，与确认框里的数字不同）`,
    nothing: '重新读取后没有可替换的内容，世界书没有改动',
    failed: '替换没有完成，世界书保持原样',
    undo: '撤销本次替换',
    undoNote: (x, y) => `已改 ${x} 条 ${y} 处 · 换书或刷新前可撤销`,
    undoConfirm: (x) => `将把刚才批量改动的 ${x} 个条目里被替换过的内容恢复到替换前，确认撤销？`,
    undoOk: '确认撤销',
    undone: (x) => `已撤销，${x} 个条目恢复到替换前`,
    undoFailed: '撤销没有完成',
    working: '处理中…',
};

/** 原始数据层里对应的键（和官方 originalWIDataKeyMap 一致） */
const ORIGINAL_KEY = { content: 'content', comment: 'comment', key: 'keys', keysecondary: 'secondary_keys' };

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** 按字面量匹配用的正则；替换一律用函数返回，避开替换串里 $ 的特殊写法 */
function matcher(query, caseSensitive) {
    return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
}

function countIn(text, re) {
    if (typeof text !== 'string' || !text) return 0;
    re.lastIndex = 0;
    let n = 0;
    while (re.exec(text)) n++;
    return n;
}

function entryName(entry) {
    const name = String(entry.comment || (Array.isArray(entry.key) ? entry.key.join(', ') : '') || `UID ${entry.uid}`);
    return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}…` : name;
}

/**
 * 在一份世界书数据里查找（只读）。
 * @returns {{ entries: number, hits: number, samples: Array<{tag: string, name: string, before: string, match: string, after: string}>, perEntry: Map<any, object> }}
 */
function scan(data, opts) {
    const re = matcher(opts.query, opts.caseSensitive);
    const samples = [];
    const perEntry = new Map();
    let hits = 0;
    const sample = (tag, entry, text) => {
        re.lastIndex = 0;
        let m;
        while (samples.length < PREVIEW_MAX && (m = re.exec(text))) {
            const flat = (s) => s.replace(/\s+/g, ' ');
            samples.push({
                tag,
                name: entryName(entry),
                before: flat(text.slice(Math.max(0, m.index - CONTEXT), m.index)),
                match: m[0],
                after: flat(text.slice(m.index + m[0].length, m.index + m[0].length + CONTEXT)),
            });
        }
    };
    for (const entry of Object.values(data?.entries || {})) {
        if (!entry || typeof entry !== 'object') continue;
        const found = {};
        let total = 0;
        if (opts.comment) {
            const n = countIn(entry.comment, re);
            if (n) { found.comment = n; total += n; sample(T.tagComment, entry, entry.comment); }
        }
        if (opts.keys) {
            for (const field of ['key', 'keysecondary']) {
                if (!Array.isArray(entry[field])) continue;
                let n = 0;
                for (const item of entry[field]) {
                    const k = countIn(item, re);
                    if (k) { n += k; sample(T.tagKeys, entry, item); }
                }
                if (n) { found[field] = n; total += n; }
            }
        }
        if (opts.content) {
            const n = countIn(entry.content, re);
            if (n) { found.content = n; total += n; sample(T.tagContent, entry, entry.content); }
        }
        if (total) { perEntry.set(entry.uid, found); hits += total; }
    }
    return { entries: perEntry.size, hits, samples, perEntry };
}

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initWiReplace(api) {
    const { LOG, ctx } = api;

    /** 运行中的一套东西；关着时是 null */
    let run = null;
    /** 官方 world-info.js 的模块（setWIOriginalDataValue、showWorldEditor 不在 getContext 里） */
    let wiModule = null;
    let utilsModule = null;

    async function officialModules() {
        if (!wiModule) wiModule = await import('/scripts/world-info.js');
        if (!utilsModule) { try { utilsModule = await import('/scripts/utils.js'); } catch { utilsModule = {}; } }
        return wiModule;
    }

    function currentBook() {
        const select = document.getElementById(SELECT_ID);
        if (!(select instanceof HTMLSelectElement) || select.value === '') return '';
        const option = select.selectedOptions[0];
        return option ? String(option.textContent || '') : '';
    }

    const toast = (kind, text) => { try { globalThis.toastr?.[kind]?.(text, 'Madeleine'); } catch { /* 提示出不来不要紧 */ } };

    // ---------- 界面 ----------

    function build() {
        const bar = el('div', 'madeleine-wir');
        bar.id = BAR_ID;
        bar.dataset.open = 'false';

        const head = el('div', 'madeleine-wir-head');
        head.setAttribute('role', 'button');
        head.tabIndex = 0;
        const arrow = el('i', 'madeleine-wir-arrow fa-solid fa-chevron-right');
        const title = el('span', 'madeleine-wir-title', T.title);
        const undoTag = el('span', 'madeleine-wir-undo-tag', T.undoable);
        undoTag.hidden = true;
        head.append(arrow, title, undoTag);

        const body = el('div', 'madeleine-wir-body');
        body.hidden = true;

        const field = (labelText, id) => {
            const row = el('label', 'madeleine-wir-field');
            row.htmlFor = id;
            const input = el('input', 'text_pole madeleine-wir-input');
            input.type = 'text';
            input.id = id;
            input.autocomplete = 'off';
            input.spellcheck = false;
            row.append(el('span', 'madeleine-wir-field-label', labelText), input);
            return { row, input };
        };
        const find = field(T.find, 'madeleine_wir_find');
        const repl = field(T.replaceWith, 'madeleine_wir_replace');

        const check = (labelText, id, checked) => {
            const label = el('label', 'checkbox_label madeleine-wir-check');
            label.htmlFor = id;
            const box = el('input');
            box.type = 'checkbox';
            box.id = id;
            box.checked = checked;
            label.append(box, el('span', '', labelText));
            return { label, box };
        };
        const cs = check(T.caseSensitive, 'madeleine_wir_case', false);
        const sContent = check(T.scopeContent, 'madeleine_wir_scope_content', true);
        const sComment = check(T.scopeComment, 'madeleine_wir_scope_comment', false);
        const sKeys = check(T.scopeKeys, 'madeleine_wir_scope_keys', false);
        const options = el('div', 'madeleine-wir-options');
        options.append(cs.label, el('span', 'madeleine-wir-scope-label', T.scope), sContent.label, sComment.label, sKeys.label);

        const note = el('small', 'madeleine-wir-note', T.note);

        const actions = el('div', 'madeleine-wir-actions');
        const findBtn = el('div', 'menu_button madeleine-wir-btn', T.doFind);
        const replaceBtn = el('div', 'menu_button madeleine-wir-btn', T.doReplace);
        for (const b of [findBtn, replaceBtn]) { b.setAttribute('role', 'button'); b.tabIndex = 0; }
        actions.append(findBtn, replaceBtn);

        const result = el('div', 'madeleine-wir-result');
        result.hidden = true;
        const undoRow = el('div', 'madeleine-wir-undo');
        undoRow.hidden = true;
        const undoBtn = el('div', 'menu_button madeleine-wir-btn', T.undo);
        undoBtn.setAttribute('role', 'button');
        undoBtn.tabIndex = 0;
        const undoNote = el('small', 'madeleine-wir-undo-note');
        undoRow.append(undoBtn, undoNote);

        body.append(find.row, repl.row, options, note, actions, result, undoRow);
        bar.append(head, body);
        return {
            bar, head, arrow, body, undoTag, result, undoRow, undoBtn, undoNote, findBtn, replaceBtn,
            find: find.input, repl: repl.input, cs: cs.box, sContent: sContent.box, sComment: sComment.box, sKeys: sKeys.box,
        };
    }

    function setOpen(open) {
        const r = run;
        if (!r) return;
        r.ui.bar.dataset.open = String(open);
        r.ui.body.hidden = !open;
        r.ui.arrow.classList.toggle('fa-chevron-right', !open);
        r.ui.arrow.classList.toggle('fa-chevron-down', open);
    }

    const setDisabled = (button, off) => {
        button.classList.toggle('disabled', off);
        button.setAttribute('aria-disabled', String(off));
    };
    const isDisabled = (button) => button.classList.contains('disabled');

    function readOptions() {
        const { ui } = run;
        return {
            query: ui.find.value,
            replacement: ui.repl.value,
            caseSensitive: ui.cs.checked,
            content: ui.sContent.checked,
            comment: ui.sComment.checked,
            keys: ui.sKeys.checked,
        };
    }

    const scopeNames = (o) => [o.content && T.scopeContent, o.comment && T.scopeComment, o.keys && T.scopeKeys].filter(Boolean).join('、');

    /** 按当前输入刷新按钮能不能点 */
    function refreshButtons() {
        const r = run;
        if (!r) return;
        const { ui } = r;
        const o = readOptions();
        const usable = o.query !== '' && (o.content || o.comment || o.keys) && !r.busy;
        setDisabled(ui.findBtn, !usable);
        const ready = usable && r.found && r.found.hits > 0;
        setDisabled(ui.replaceBtn, !ready);
        ui.replaceBtn.textContent = ready ? T.doReplaceN(r.found.hits) : T.doReplace;
        for (const input of [ui.find, ui.repl, ui.cs, ui.sContent, ui.sComment, ui.sKeys]) input.disabled = r.busy;
        setDisabled(ui.undoBtn, r.busy);
        ui.bar.dataset.busy = String(r.busy);
    }

    /** 旧的查找结果作废 */
    function clearFound() {
        const r = run;
        if (!r) return;
        r.found = null;
        r.ui.result.hidden = true;
        r.ui.result.replaceChildren();
        refreshButtons();
    }

    function showMessage(text) {
        const r = run;
        if (!r) return;
        r.ui.result.replaceChildren(el('div', 'madeleine-wir-count', text));
        r.ui.result.hidden = false;
    }

    function renderFound() {
        const r = run;
        if (!r || !r.found) return;
        const { ui, found } = r;
        const box = ui.result;
        box.replaceChildren();
        box.append(el('div', 'madeleine-wir-count', found.hits ? T.hits(found.entries, found.hits) : T.noHits));
        if (found.hits) {
            const list = el('ul', 'madeleine-wir-samples');
            const item = (s) => {
                const li = el('li', 'madeleine-wir-sample');
                const text = el('span', 'madeleine-wir-sample-text');
                text.append(document.createTextNode(s.before), el('mark', 'madeleine-wir-mark', s.match), document.createTextNode(s.after));
                li.append(el('span', 'madeleine-wir-tag', s.tag), el('span', 'madeleine-wir-sample-name', s.name), text);
                return li;
            };
            const shown = Math.min(found.samples.length, PREVIEW_FIRST);
            for (let i = 0; i < shown; i++) list.append(item(found.samples[i]));
            box.append(list);
            const listed = Math.min(found.hits, PREVIEW_MAX);
            const tail = () => { if (found.hits > listed) box.append(el('small', 'madeleine-wir-rest', T.rest(found.hits - listed))); };
            if (listed > shown) {
                const more = el('div', 'menu_button madeleine-wir-btn madeleine-wir-more', T.more(listed - shown));
                more.setAttribute('role', 'button');
                more.tabIndex = 0;
                more.addEventListener('click', () => {
                    for (let i = shown; i < found.samples.length; i++) list.append(item(found.samples[i]));
                    more.remove();
                    tail();
                });
                box.append(more);
            } else {
                tail();
            }
        }
        box.hidden = false;
        refreshButtons();
    }

    function renderUndo() {
        const r = run;
        if (!r) return;
        const { ui, undo } = r;
        const has = !!undo;
        ui.undoRow.hidden = !has;
        ui.undoTag.hidden = !has;
        ui.undoNote.textContent = has ? T.undoNote(undo.entries, undo.hits) : '';
    }

    /** 栏只在选中了一本书时出现；换了书：结果和撤销缓存清空，输入保留 */
    function syncBook() {
        const r = run;
        if (!r) return;
        const name = currentBook();
        const list = document.getElementById(LIST_ID);
        if (list && r.ui.bar.parentElement !== list.parentElement) list.before(r.ui.bar); // 万一被别的代码挪走或删掉
        r.ui.bar.hidden = !name;
        if (name !== r.book) {
            r.book = name;
            r.undo = null;
            r.token++;
            clearFound();
            renderUndo();
        }
    }

    // ---------- 查找 ----------

    async function doFind() {
        const r = run;
        if (!r || r.busy) return;
        const name = currentBook();
        const o = readOptions();
        if (!name || o.query === '' || !(o.content || o.comment || o.keys)) return;
        const token = ++r.token;
        r.busy = true;
        refreshButtons();
        try {
            const data = await ctx().loadWorldInfo(name);
            if (run !== r || token !== r.token || currentBook() !== name) return;
            const res = scan(data, o);
            r.found = { ...res, book: name, options: o };
            renderFound();
        } catch (error) {
            console.warn(LOG, 'wi replace: find failed', error);
        } finally {
            r.busy = false;
            if (run === r) refreshButtons();
        }
    }

    // ---------- 替换与撤销 ----------

    function confirmContent(name, o, found) {
        const box = el('div', 'madeleine-wir-confirm');
        box.append(el('h3', '', T.confirmTitle));
        box.append(el('div', '', T.confirmBook(name)));
        if (o.replacement === '') box.append(el('div', 'madeleine-wir-confirm-delete', T.confirmDelete(o.query)));
        else box.append(el('div', '', T.confirmWhat(o.query, o.replacement)));
        box.append(el('div', '', T.confirmScope(scopeNames(o), found.entries, found.hits)));
        box.append(el('div', 'madeleine-wir-confirm-warn', T.confirmWarn));
        return box;
    }

    async function ask(content, okButton) {
        const c = ctx();
        const result = await c.callGenericPopup(content, c.POPUP_TYPE.CONFIRM, '', { okButton, cancelButton: T.cancel });
        return result === c.POPUP_RESULT?.AFFIRMATIVE || result === 1 || result === true;
    }

    /** 列表重画是异步的：等它不再变动 */
    function settled(list, quiet = 140, limit = 4000) {
        return new Promise((resolve) => {
            let timer = 0;
            const finish = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(); };
            const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(finish, quiet); });
            observer.observe(list, { childList: true });
            timer = setTimeout(finish, quiet);
            const cap = setTimeout(finish, limit);
        });
    }

    /**
     * 让编辑器重新取数据、重画，并把页码、展开着的条目、滚动位置放回去。
     */
    async function refreshEditor(name) {
        const wi = await officialModules();
        const list = document.getElementById(LIST_ID);
        const panel = document.getElementById(PANEL_ID);
        if (!list || currentBook() !== name) return;
        const $ = globalThis.jQuery;
        const pager = $ ? $('#world_info_pagination') : null;
        let page = 1;
        try { page = Number(pager?.pagination('getCurrentPageNum')) || 1; } catch { page = 1; }
        const scrollTop = panel ? panel.scrollTop : 0;
        const openUids = [];
        for (const entry of list.querySelectorAll(':scope > .world_entry')) {
            const content = entry.querySelector('.inline-drawer > .inline-drawer-content');
            if (content && getComputedStyle(content).display !== 'none') openUids.push(entry.getAttribute('uid'));
        }
        await wi.showWorldEditor(name);
        await settled(list);
        if (page > 1) {
            try { pager.pagination('go', page); } catch (error) { console.warn(LOG, 'wi replace: page restore failed', error); }
            await settled(list);
        }
        if (run === null || currentBook() !== name) return;
        const toggleDrawer = utilsModule?.toggleDrawer;
        if (typeof toggleDrawer === 'function') {
            for (const uid of openUids) {
                const drawer = list.querySelector(`:scope > .world_entry[uid="${CSS.escape(String(uid))}"] .inline-drawer`);
                if (drawer) toggleDrawer(drawer, true); // 官方的无动画展开（「全部展开」用的就是它）
            }
        }
        if (panel) panel.scrollTop = scrollTop;
    }

    /** 把一条里命中的地方换掉；返回这条被改动字段的原值和处数（没改动返回 null） */
    function applyToEntry(wi, data, entry, o, re) {
        const before = {};
        let hits = 0;
        const swap = (text) => text.replace(re, () => o.replacement);
        if (o.comment && typeof entry.comment === 'string') {
            const n = countIn(entry.comment, re);
            if (n) {
                before.comment = entry.comment;
                entry.comment = swap(entry.comment);
                wi.setWIOriginalDataValue(data, entry.uid, ORIGINAL_KEY.comment, entry.comment);
                hits += n;
            }
        }
        if (o.keys) {
            for (const field of ['key', 'keysecondary']) {
                if (!Array.isArray(entry[field])) continue;
                let n = 0;
                for (const item of entry[field]) n += countIn(item, re);
                if (!n) continue;
                before[field] = [...entry[field]];
                // 替换后变成空的关键词剔除：官方界面里手动清空一个关键词时，这个元素也是直接消失
                entry[field] = entry[field].map(item => (typeof item === 'string' ? swap(item) : item)).filter(item => typeof item !== 'string' || item.trim() !== '');
                wi.setWIOriginalDataValue(data, entry.uid, ORIGINAL_KEY[field], entry[field]);
                hits += n;
            }
        }
        if (o.content && typeof entry.content === 'string') {
            const n = countIn(entry.content, re);
            if (n) {
                before.content = entry.content;
                entry.content = swap(entry.content);
                wi.setWIOriginalDataValue(data, entry.uid, ORIGINAL_KEY.content, entry.content);
                hits += n;
            }
        }
        return hits ? { before, hits } : null;
    }

    async function doReplace() {
        const r = run;
        if (!r || r.busy || !r.found || !r.found.hits) return;
        const name = r.found.book;
        const o = r.found.options;
        const shown = { entries: r.found.entries, hits: r.found.hits };
        if (currentBook() !== name) return;
        r.busy = true;
        refreshButtons();
        try {
            if (!(await ask(confirmContent(name, o, shown), T.confirmOk))) return;
            if (run !== r || currentBook() !== name) return;
            showMessage(T.working);
            const wi = await officialModules();
            const data = await ctx().loadWorldInfo(name);   // 重新取一次，不用查找时的旧数据
            if (!data || !data.entries) throw new Error('world info unavailable');
            const re = matcher(o.query, o.caseSensitive);
            const changed = new Map();
            let hits = 0;
            for (const entry of Object.values(data.entries)) {
                if (!entry || typeof entry !== 'object') continue;
                const res = applyToEntry(wi, data, entry, o, re);
                if (res) { changed.set(entry.uid, res.before); hits += res.hits; }
            }
            if (!changed.size) {
                r.found = null;
                showMessage(T.nothing);
                return;
            }
            await ctx().saveWorldInfo(name, data, true);     // 立即落盘
            r.undo = { book: name, before: changed, entries: changed.size, hits };
            r.found = null;
            const same = changed.size === shown.entries && hits === shown.hits;
            showMessage(same ? T.done(changed.size, hits) : T.doneDiffers(changed.size, hits));
            toast(same ? 'success' : 'warning', same ? T.done(changed.size, hits) : T.doneDiffers(changed.size, hits));
            renderUndo();
            setOpen(true);
            await refreshEditor(name);
        } catch (error) {
            console.warn(LOG, 'wi replace: replace failed', error);
            if (run === r) showMessage(T.failed);
            toast('error', T.failed);
        } finally {
            r.busy = false;
            if (run === r) refreshButtons();
        }
    }

    async function doUndo() {
        const r = run;
        if (!r || r.busy || !r.undo) return;
        const undo = r.undo;
        const name = undo.book;
        if (currentBook() !== name) return;
        r.busy = true;
        refreshButtons();
        try {
            if (!(await ask(el('div', 'madeleine-wir-confirm', T.undoConfirm(undo.entries)), T.undoOk))) return;
            if (run !== r || currentBook() !== name || r.undo !== undo) return;
            const wi = await officialModules();
            const data = await ctx().loadWorldInfo(name);
            if (!data || !data.entries) throw new Error('world info unavailable');
            let restored = 0;
            for (const [uid, before] of undo.before) {
                const entry = data.entries[uid];
                if (!entry || typeof entry !== 'object') continue; // 这条之后被删掉了
                for (const [field, value] of Object.entries(before)) {
                    entry[field] = Array.isArray(value) ? [...value] : value;
                    wi.setWIOriginalDataValue(data, entry.uid, ORIGINAL_KEY[field], entry[field]);
                }
                restored++;
            }
            await ctx().saveWorldInfo(name, data, true);
            r.undo = null;
            r.found = null;
            renderUndo();
            showMessage(T.undone(restored));
            toast('success', T.undone(restored));
            await refreshEditor(name);
        } catch (error) {
            console.warn(LOG, 'wi replace: undo failed', error);
            toast('error', T.undoFailed);
        } finally {
            r.busy = false;
            if (run === r) refreshButtons();
        }
    }

    // ---------- 开和关 ----------

    function start() {
        if (run) return;
        const list = document.getElementById(LIST_ID);
        const select = document.getElementById(SELECT_ID);
        if (!list || !select) return;
        document.getElementById(BAR_ID)?.remove();
        const ui = build();
        const abort = new AbortController();
        const r = run = { ui, abort, book: '', found: null, undo: null, busy: false, token: 0, observers: [], jq: null };
        const opt = { signal: abort.signal };
        const safe = (fn) => (...args) => { try { const p = fn(...args); if (p?.catch) p.catch(error => console.warn(LOG, 'wi replace failed', error)); } catch (error) { console.warn(LOG, 'wi replace failed', error); } };
        const press = (node, fn) => {
            node.addEventListener('click', safe(() => { if (!isDisabled(node)) return fn(); }), opt);
            node.addEventListener('keydown', safe((e) => { if ((e.key === 'Enter' || e.key === ' ') && !isDisabled(node)) { e.preventDefault(); return fn(); } }), opt);
        };
        press(ui.head, () => setOpen(ui.body.hidden));
        press(ui.findBtn, doFind);
        press(ui.replaceBtn, doReplace);
        press(ui.undoBtn, doUndo);
        for (const input of [ui.find, ui.repl]) input.addEventListener('input', safe(clearFound), opt);
        for (const box of [ui.cs, ui.sContent, ui.sComment, ui.sKeys]) box.addEventListener('change', safe(clearFound), opt);
        ui.find.addEventListener('keydown', safe((e) => { if (e.key === 'Enter' && !e.isComposing && !isDisabled(ui.findBtn)) { e.preventDefault(); return doFind(); } }), opt);

        list.before(ui.bar);

        // 换书、书被删、改名：官方都会重画条目列表（并在没有书时把它藏起来），列表一变就核对一次当前书名
        const mo = new MutationObserver(safe(syncBook));
        mo.observe(list, { childList: true, attributes: true, attributeFilter: ['style'] });
        r.observers.push(mo);
        // 官方换书是用 jQuery 触发的 change，原生监听收不到，所以也用 jQuery 挂一个（带命名空间，关掉时只摘自己的）
        const $ = globalThis.jQuery;
        if ($) {
            r.jq = $(select);
            r.jq.on('change.madeleineWiReplace', safe(() => { syncBook(); setTimeout(safe(syncBook), 0); }));
        }
        select.addEventListener('change', safe(syncBook), opt);
        r.book = currentBook();
        ui.bar.hidden = !r.book;
        refreshButtons();
        renderUndo();
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        r.abort.abort();
        for (const observer of r.observers) observer.disconnect();
        try { r.jq?.off('change.madeleineWiReplace'); } catch { /* 没挂上就不用摘 */ }
        r.ui.bar.remove();
        document.getElementById(BAR_ID)?.remove();
    }

    const toggle = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'wi replace: toggle failed', error);
        }
    };
    if (api.isOn('wiReplace')) toggle(true);
    return toggle;
}
