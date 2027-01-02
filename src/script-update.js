// Madeleine · 第二十一项：更新酒馆助手脚本时保留数据。
// 酒馆助手的导入没有「更新」：每次导入都是一条新脚本。这里在「全局脚本」「角色脚本」每条脚本那一行的删除按钮前
// 加一个「导入新版本」按钮：
//   1. 点按钮：记下这一行的脚本 id 和它在哪个库（global / character），打开自己的隐藏文件选择框。
//   2. 选好文件：确认一次「用〈新〉更新〈旧〉」。
//   3. 写入：旧版开着的话先关掉旧版（一次写入），隔一小段再把新版插到旧版正下方（同一个文件夹里），
//      新版沿用旧版的开关状态；旧版 data 带给新版（旧值优先；对象一层层往下合，新文件独有的键保留；数组整个用旧的）；
//      同名按钮的显示状态、按钮总开关沿用旧版。新版一律发新 id（和酒馆助手自己的导入一样）。
//   4. 完成：说明带过来了什么，问要不要删旧版。
//
// 只用酒馆助手挂在主窗口上的公开接口：
//     window.TavernHelper.getScriptTrees({ type })            读脚本树（每次都是新拷贝）
//     window.TavernHelper.updateScriptTreesWith(fn, { type }) 读出→改→写回
// 界面上只认酒馆助手自己写在节点上的三个标记：#tavern_helper、[data-container-type]、[data-type="script"][data-script-id]。
// 预设脚本、世界书脚本那两栏不加按钮（预设脚本归「导入新版本（保留填写的设置）」管）。
// 不替换、不包裹任何官方函数或酒馆助手的函数。脚本内容原样存放，一个字不改。

import { isScriptFile } from './theme-scripts.js';

const ROOT_ID = 'tavern_helper';
const PICK_ID = 'madeleine_script_update_file';
const BTN_CLASS = 'madeleine-su-btn';
const TYPES = ['global', 'character'];
const ROW_SELECTOR = TYPES.map(t => `[data-container-type="${t}"] [data-type="script"][data-script-id]`).join(',');
const KEEP_FIELDS = ['name', 'content', 'info', 'button', 'data', 'export_with'];

/** 先停后启：两次写入之间留一小段，让停掉的旧版先收拾完 */
const GAP_MS = 60;
/** 酒馆助手的面板晚出现时补查的间隔 */
const LATE_MS = [1000, 2000, 5000, 10000];
const INJECT_DELAY_MS = 50;

const T = {
    title: '导入新版本（保留这条脚本的数据）',
    notScript: '这个文件不是酒馆助手脚本（可能是脚本文件夹、美化主题或其他文件），请选择作者提供的单个脚本文件（.json）。',
    gone: '没有找到要更新的那条脚本，可能已被删除或移走，请重新点一次。',
    unavailable: '酒馆助手暂时不可用，请刷新网页后再试。',
    askUpdate: (oldName, newName) => `用「${newName}」更新「${oldName}」？`,
    askUpdateHint: '新版会放在旧版的正下方，沿用旧版的开关状态，并带上旧版存在脚本里的数据；旧版先关闭保留，更新完再问是否删除。',
    updateOk: '更新',
    cancel: '取消',
    writeFailed: '没能写入酒馆助手的脚本库，旧版保持原样。',
    done: (newName) => `已更新为「${newName}」`,
    carriedData: (n) => `脚本自带的数据已带过来（${n} 项）。`,
    carriedNone: '这条脚本没有存在自己身上的数据，无需搬运。',
    carriedButtons: (n) => `按钮的显示状态已沿用（${n} 个同名按钮）。`,
    stateOn: '新版的开关已打开（沿用旧版），旧版已关闭。',
    stateOff: '新版的开关沿用旧版，保持关闭。',
    elsewhere: '脚本存在聊天记录、酒馆设置里的内容不跟脚本走，新版会自行读取，无需搬运。',
    askDelete: (oldName) => `要删掉旧版「${oldName}」吗？`,
    deleteOk: '删除旧版',
    deleteCancel: '保留旧版',
    deleted: (name) => `已删除旧版「${name}」`,
    deleteFailed: (name) => `旧版「${name}」没有删掉`,
    kept: (name) => `旧版「${name}」已保留并关闭`,
    keptOff: (name) => `旧版「${name}」已保留`,
};

/** 给测试看的：writes＝脚本树写入次数，log＝每次写入的种类，observers／timers＝此刻挂着的数目 */
export const scriptUpdateStats = { clicks: 0, picked: 0, updated: 0, deleted: 0, kept: 0, writes: 0, log: [], observers: 0, timers: 0, injected: 0, lastCarried: null };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** 在脚本树（两层）里按 id 找脚本：返回它所在的数组和下标 */
export function locateScript(tree, id) {
    if (!Array.isArray(tree) || typeof id !== 'string' || !id) return null;
    for (let i = 0; i < tree.length; i++) {
        const item = tree[i];
        if (!isPlainObject(item)) continue;
        if (item.type === 'folder') {
            if (!Array.isArray(item.scripts)) continue;
            const j = item.scripts.findIndex(s => isPlainObject(s) && s.type !== 'folder' && s.id === id);
            if (j !== -1) return { list: item.scripts, index: j, script: item.scripts[j] };
        } else if (item.id === id) {
            return { list: tree, index: i, script: item };
        }
    }
    return null;
}

/** 旧数据盖在新数据上：两边都是普通对象的键往下一层层合，其余（含数组）整个用旧值；新文件独有的键保留 */
export function mergeData(fresh, old) {
    if (!isPlainObject(fresh) || !isPlainObject(old)) return clone(old);
    const out = clone(fresh);
    for (const [k, v] of Object.entries(old)) out[k] = k in out ? mergeData(out[k], v) : clone(v);
    return out;
}

/**
 * 按旧脚本和新文件拼出新版脚本（不含 id）。
 * @returns {{ script: object, carried: { data: number, buttons: number } }}
 */
export function buildUpdated(old, json, fallbackName) {
    const script = { type: 'script' };
    for (const k of KEEP_FIELDS) if (json[k] !== undefined) script[k] = clone(json[k]);
    if (typeof script.name !== 'string' || !script.name) script.name = String(fallbackName || old?.name || '');
    script.enabled = old?.enabled === true;

    const carried = { data: 0, buttons: 0 };
    const oldData = isPlainObject(old?.data) ? old.data : {};
    const oldKeys = Object.keys(oldData);
    if (oldKeys.length) {
        script.data = mergeData(isPlainObject(script.data) ? script.data : {}, oldData);
        carried.data = oldKeys.length;
    }

    if (isPlainObject(old?.button)) {
        if (!isPlainObject(script.button)) script.button = {};
        if (typeof old.button.enabled === 'boolean') script.button.enabled = old.button.enabled;
        const oldButtons = Array.isArray(old.button.buttons) ? old.button.buttons : [];
        if (Array.isArray(script.button.buttons)) {
            for (const b of script.button.buttons) {
                if (!isPlainObject(b)) continue;
                const before = oldButtons.find(x => isPlainObject(x) && String(x.name) === String(b.name));
                if (before && typeof before.visible === 'boolean') { b.visible = before.visible; carried.buttons++; }
            }
        }
    }
    return { script, carried };
}

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initScriptUpdate(api) {
    const { LOG, ctx } = api;
    const stats = scriptUpdateStats;

    /** 运行中的一套东西；关着时是 null */
    let run = null;
    /** 所有更新排成一队 */
    let queue = Promise.resolve();

    const guard = (fn) => (...args) => {
        try {
            const r = fn(...args);
            if (r && typeof r.catch === 'function') r.catch(error => console.warn(LOG, 'script update failed', error));
            return r;
        } catch (error) {
            console.warn(LOG, 'script update failed', error);
        }
    };

    const helper = () => {
        const th = window.TavernHelper;
        return th && typeof th.getScriptTrees === 'function' && typeof th.updateScriptTreesWith === 'function' ? th : null;
    };
    const newId = () => {
        try {
            const id = ctx().uuidv4?.();
            if (typeof id === 'string' && id) return id;
        } catch { /* 用下面的 */ }
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    };

    function readTree(type) {
        const th = helper();
        if (!th) return null;
        try {
            const tree = th.getScriptTrees({ type });
            return Array.isArray(tree) ? tree : null;
        } catch (error) {
            console.warn(LOG, 'script update: read failed', error);
            return null;
        }
    }
    /** 读出→改→写回；fn 返回 false 表示不写 */
    async function writeTree(type, kind, fn) {
        const th = helper();
        if (!th) return false;
        let wrote = false;
        try {
            await th.updateScriptTreesWith((tree) => {
                if (fn(tree) !== false) wrote = true;
                return tree;
            }, { type });
        } catch (error) {
            console.warn(LOG, 'script update: write failed', error);
            return false;
        }
        if (wrote) { stats.writes++; stats.log.push(kind); if (stats.log.length > 200) stats.log.shift(); }
        return wrote;
    }

    // ---------- 弹窗 ----------

    function body(text, hints) {
        const root = document.createElement('div');
        root.className = 'madeleine-pu';
        const title = document.createElement('div');
        title.className = 'madeleine-pu-title';
        title.textContent = text;
        root.append(title);
        for (const hint of hints || []) {
            const small = document.createElement('div');
            small.className = 'madeleine-pu-hint';
            small.textContent = hint;
            root.append(small);
        }
        return root;
    }
    async function confirm(r, node, okButton, cancelButton) {
        const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
        if (typeof Popup !== 'function') return false;
        const popup = new Popup(node, POPUP_TYPE.CONFIRM, '', { okButton, cancelButton });
        r.popup = popup;
        let result;
        try { result = await popup.show(); } finally { if (r.popup === popup) r.popup = null; }
        return result === POPUP_RESULT.AFFIRMATIVE;
    }

    // ---------- 更新 ----------

    async function update(r, target, file) {
        let json = null;
        try { json = JSON.parse(await file.text()); } catch { json = null; }
        if (run !== r) return;
        if (!isScriptFile(json)) { toastr.warning(T.notScript); return; }
        if (!helper()) { toastr.warning(T.unavailable); return; }
        const { id: oldId, type } = target;

        const found = locateScript(readTree(type), oldId);
        if (!found) { toastr.warning(T.gone); return; }
        const oldName = String(found.script.name ?? '');
        const fallbackName = file.name.replace(/\.[^/.]+$/, '');
        const newName = typeof json.name === 'string' && json.name ? json.name : fallbackName;

        if (!await confirm(r, body(T.askUpdate(oldName, newName), [T.askUpdateHint]), T.updateOk, T.cancel)) return;
        if (run !== r) return;

        // 旧版开着：先关旧版，让它收拾完，再放新版
        const wasEnabled = found.script.enabled === true;
        let freshId = '';
        let carried = null;
        const insert = (tree) => {
            const at = locateScript(tree, oldId);
            if (!at) return false;
            const built = buildUpdated({ ...at.script, enabled: wasEnabled }, json, fallbackName);
            const ids = new Set();
            for (const item of tree) {
                if (!isPlainObject(item)) continue;
                ids.add(item.id);
                if (item.type === 'folder' && Array.isArray(item.scripts)) for (const s of item.scripts) if (isPlainObject(s)) ids.add(s.id);
            }
            do { freshId = newId(); } while (ids.has(freshId));
            built.script.id = freshId;
            carried = built.carried;
            at.script.enabled = false;
            at.list.splice(at.index + 1, 0, built.script);
        };
        if (wasEnabled) {
            const stopped = await writeTree(type, 'stop-old', (tree) => {
                const at = locateScript(tree, oldId);
                if (!at) return false;
                at.script.enabled = false;
            });
            if (!stopped) { toastr.warning(T.gone); return; }
            await sleep(GAP_MS);
        }
        await writeTree(type, 'insert-new', insert);
        const after = readTree(type);
        if (!freshId || !locateScript(after, freshId)) {
            // 新版没放进去：把旧版的开关还回去
            if (wasEnabled) {
                await writeTree(type, 'restore-old', (tree) => {
                    const at = locateScript(tree, oldId);
                    if (!at) return false;
                    at.script.enabled = true;
                });
            }
            toastr.error(T.writeFailed);
            return;
        }
        stats.updated++;
        stats.lastCarried = { ...carried, wasEnabled, oldId, newId: freshId, type };
        if (run !== r) return;

        const lines = [
            carried.data > 0 ? T.carriedData(carried.data) : T.carriedNone,
            ...(carried.buttons > 0 ? [T.carriedButtons(carried.buttons)] : []),
            wasEnabled ? T.stateOn : T.stateOff,
            T.elsewhere,
        ];
        const root = body(T.done(newName), lines);
        const ask = document.createElement('div');
        ask.className = 'madeleine-pu-title madeleine-su-ask';
        ask.textContent = T.askDelete(oldName);
        root.append(ask);
        const remove = await confirm(r, root, T.deleteOk, T.deleteCancel);
        if (!remove) { stats.kept++; toastr.info(wasEnabled ? T.kept(oldName) : T.keptOff(oldName)); return; }

        // 只在新版还在的时候删旧版
        const removed = await writeTree(type, 'delete-old', (tree) => {
            if (!locateScript(tree, freshId)) return false;
            const at = locateScript(tree, oldId);
            if (!at) return false;
            at.list.splice(at.index, 1);
        });
        if (removed && !locateScript(readTree(type), oldId)) { stats.deleted++; toastr.success(T.deleted(oldName)); }
        else toastr.warning(T.deleteFailed(oldName));
    }

    // ---------- 按钮与文件框 ----------

    function makeButton(like) {
        const btn = document.createElement('div');
        // 样式跟着旁边的删除按钮走（酒馆助手自己的类名），不自己另写一套
        btn.className = `${like.className} ${BTN_CLASS}`;
        btn.title = T.title;
        btn.setAttribute('role', 'button');
        btn.tabIndex = 0;
        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-file-arrow-up';
        btn.append(icon);
        return btn;
    }

    function inject(r) {
        if (!r.root?.isConnected) return;
        for (const row of r.root.querySelectorAll(ROW_SELECTOR)) {
            if (row.querySelector(`.${BTN_CLASS}`)) continue;
            const trash = row.querySelector('i.fa-trash')?.parentElement;
            if (!trash || !row.contains(trash)) continue;
            trash.before(makeButton(trash));
            stats.injected++;
        }
    }

    function scheduleInject(r) {
        if (r.injectTimer) return;
        r.injectTimer = setTimeout(guard(() => {
            r.injectTimer = 0;
            stats.timers--;
            if (run === r) inject(r);
        }), INJECT_DELAY_MS);
        stats.timers++;
    }

    function targetOf(btn) {
        const row = btn.closest('[data-type="script"][data-script-id]');
        const type = btn.closest('[data-container-type]')?.getAttribute('data-container-type');
        const id = row?.getAttribute('data-script-id');
        if (!id || !TYPES.includes(type)) return null;
        return { id, type };
    }

    function onActivate(r, event) {
        const btn = event.target?.closest?.(`.${BTN_CLASS}`);
        if (!btn || !r.root?.contains(btn)) return;
        if (event.type === 'keydown') {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
        }
        event.stopPropagation();
        const target = targetOf(btn);
        if (!target) return;
        stats.clicks++;
        r.target = target;
        const pick = ensurePick(r);
        pick.value = '';
        pick.click();
    }

    function ensurePick(r) {
        let pick = document.getElementById(PICK_ID);
        if (!pick) {
            pick = document.createElement('input');
            pick.type = 'file';
            pick.id = PICK_ID;
            pick.accept = '.json';
            pick.hidden = true;
            pick.addEventListener('change', r.onPicked);
            pick.addEventListener('cancel', r.onPickCancel);
            document.body.append(pick);
        }
        return pick;
    }

    function onPicked(r, event) {
        const file = event.target?.files?.[0];
        const target = r.target;
        r.target = null;
        if (event.target) event.target.value = '';
        if (!file || !target) return;
        stats.picked++;
        const next = queue.then(() => (run === r ? update(r, target, file) : undefined));
        queue = next.catch(error => console.warn(LOG, 'script update failed', error));
    }

    function attach(r) {
        const root = document.getElementById(ROOT_ID);
        if (!root) return false;
        r.root = root;
        root.addEventListener('click', r.onActivate, true);
        root.addEventListener('keydown', r.onActivate, true);
        r.observer = new MutationObserver(() => scheduleInject(r));
        r.observer.observe(root, { childList: true, subtree: true });
        stats.observers++;
        inject(r);
        return true;
    }

    // ---------- 开关 ----------

    function start() {
        if (run) return;
        const r = { root: null, observer: null, injectTimer: 0, lateTimers: [], target: null, popup: null };
        r.onActivate = guard((event) => onActivate(r, event));
        r.onPicked = guard((event) => onPicked(r, event));
        r.onPickCancel = guard(() => { r.target = null; });
        run = r;
        if (attach(r)) return;
        // 酒馆助手的面板比这边晚出现：过一会儿再看几次
        for (const ms of LATE_MS) {
            const timer = setTimeout(guard(() => {
                stats.timers--;
                r.lateTimers = r.lateTimers.filter(t => t !== timer);
                if (run !== r || r.root) return;
                if (attach(r)) { for (const t of r.lateTimers) { clearTimeout(t); stats.timers--; } r.lateTimers = []; }
            }), ms);
            r.lateTimers.push(timer);
            stats.timers++;
        }
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        for (const t of r.lateTimers) { clearTimeout(t); stats.timers--; }
        r.lateTimers = [];
        if (r.injectTimer) { clearTimeout(r.injectTimer); r.injectTimer = 0; stats.timers--; }
        if (r.observer) { r.observer.disconnect(); r.observer = null; stats.observers--; }
        if (r.root) {
            r.root.removeEventListener('click', r.onActivate, true);
            r.root.removeEventListener('keydown', r.onActivate, true);
            for (const btn of r.root.querySelectorAll(`.${BTN_CLASS}`)) btn.remove();
        }
        document.getElementById(PICK_ID)?.remove();
        try { r.popup?.complete?.(ctx().POPUP_RESULT?.CANCELLED); } catch { /* 弹窗已经关了 */ }
    }

    const onToggle = guard((on) => { if (on) start(); else stop(); });
    if (api.settings().scriptUpdate) start();
    return onToggle;
}
