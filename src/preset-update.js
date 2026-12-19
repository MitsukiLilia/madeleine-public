// Madeleine · 第十六项：更新预设时保留填写的设置。
// 对话补全预设面板的导入按钮旁加一个「导入新版本」按钮：
//   1. 点按钮：记下当前选中的预设名和它此刻的内容（深拷贝；酒馆助手那块从 readPresetExtensionField 取，选中预设读的是内存里的最新值），
//      打开自己的隐藏文件选择框。
//   2. 选好文件：用 DataTransfer 放进官方的 #openai_preset_import_file，派发官方监听的 input 事件，后面全由官方导入流程处理
//      （预设名取文件名、敏感字段询问、同名覆盖确认、写盘、切换）。
//   3. OAI_PRESET_IMPORT_READY（官方在覆盖确认之后、写盘之前发，data 可改）：只在这次导入由本按钮发起时生效（一次性标记），
//      按脚本 id 把旧预设 extensions.tavern_helper.scripts[].data 搬进新 data 里为空的同 id 脚本；预设级 variables 同样处理。
//   4. 完成：官方应用预设末尾发 PRESET_CHANGED {apiId:'openai', name}；在它之后等 getPresetApplicationPromise() 结束，
//      再出提示；等页面上别的弹窗（正则、酒馆助手脚本的启用询问）都问完，名字变了问要不要删旧版（官方 preset manager 的 deletePreset(name)），名字没变提示刷新页面。
// 标记作废：自己的文件框取消、官方导入按钮被点、官方文件框收到不是本次的文件、交出文件后 5 秒内既没有弹窗也没有 IMPORT_READY
// （文件读不出来）、官方弹窗关掉后仍没有 IMPORT_READY（取消了覆盖或敏感字段询问）、IMPORT_READY 后 20 秒内没有完成（写盘失败）、
// 关开关、总超时。
// 不替换、不包裹任何官方函数。

const BTN_ID = 'madeleine_update_oai_preset';
const PICK_ID = 'madeleine_update_oai_preset_file';
const OFFICIAL_BTN = 'import_oai_preset';
const OFFICIAL_INPUT = 'openai_preset_import_file';

const NO_DIALOG_MS = 5000;
const DIALOG_GONE_MS = 500;
const READY_TO_DONE_MS = 20000;
const TOTAL_MS = 10 * 60 * 1000;
const POLL_MS = 200;
// 问「删旧版／刷新」之前，等别的弹窗都问完：酒馆的正则询问、酒馆助手的脚本询问（它读完新预设才弹，比这边晚）
const QUIET_MS = 1200;
const QUIET_CAP_MS = 5 * 60 * 1000;
const OTHER_POPUPS = 'dialog.popup[open], .vfm, .TH-popup';

const T = {
    title: '导入新版本（保留填写的设置）',
    moved: (from, list) => `已从「${from}」带过来：${list.join('、')}的设置`,
    nothing: '没有找到需要带过来的脚本设置',
    variables: '预设变量',
    askDelete: (name) => `要删掉旧版「${name}」吗？`,
    askDeleteHint: '填写的设置已经带到新版里，删掉旧版不会丢失它们。',
    deleteOk: '删除旧版',
    deleteCancel: '保留',
    deleted: (name) => `已删除旧版「${name}」`,
    deleteFailed: (name) => `旧版「${name}」没有删掉`,
    askReload: '需要刷新页面，新版脚本才会生效',
    askReloadHint: '同名覆盖了正在使用的预设，酒馆助手要重新读取它。',
    reloadOk: '现在刷新',
    reloadCancel: '稍后',
};

/** 给测试看的计数（只增不减） */
export const presetUpdateStats = { clicks: 0, handed: 0, merged: 0, finished: 0, dropped: 0, lastDrop: '', lastMoved: [] };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * 「没填过」：undefined、null、只有空白的字符串、空数组或元素全是「没填过」的数组、
 * 空对象或所有值都是「没填过」的对象（空骨架）。数字和布尔值算填过。
 */
export function isBlank(v) {
    if (v === undefined || v === null) return true;
    if (typeof v === 'string') return v.trim() === '';
    if (Array.isArray(v)) return v.every(isBlank);
    if (typeof v === 'object') return Object.values(v).every(isBlank);
    return false;
}

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** 脚本树（两层：脚本，或装着脚本的文件夹）里所有脚本 */
function scriptsOf(tree) {
    const out = [];
    if (!Array.isArray(tree)) return out;
    for (const item of tree) {
        if (!isPlainObject(item)) continue;
        if (item.type === 'folder') {
            if (Array.isArray(item.scripts)) for (const s of item.scripts) if (isPlainObject(s) && s.type !== 'folder') out.push(s);
        } else {
            out.push(item);
        }
    }
    return out;
}

/**
 * 把旧预设的酒馆助手数据搬进新预设 data（就地修改 data.extensions.tavern_helper，别的不动）。
 * @param {object} data 新预设（官方 IMPORT_READY 给的 data）
 * @param {object|null} oldTh 旧预设的 extensions.tavern_helper（已深拷贝）
 * @returns {{ scripts: string[], variables: boolean }}
 */
export function carryOver(data, oldTh) {
    const result = { scripts: [], variables: false };
    if (!isPlainObject(data) || !isPlainObject(oldTh)) return result;
    const th = data.extensions?.tavern_helper;
    if (!isPlainObject(th)) return result;

    const oldById = new Map();
    for (const s of scriptsOf(oldTh.scripts)) {
        if (typeof s.id === 'string' && s.id && !oldById.has(s.id)) oldById.set(s.id, s);
    }
    for (const s of scriptsOf(th.scripts)) {
        const old = typeof s.id === 'string' ? oldById.get(s.id) : undefined;
        if (!old) continue;
        if (isBlank(s.data) && !isBlank(old.data)) {
            s.data = clone(old.data);
            result.scripts.push(String(s.name || old.name || s.id));
        }
    }
    if (isBlank(th.variables) && !isBlank(oldTh.variables)) {
        th.variables = clone(oldTh.variables);
        result.variables = true;
    }
    return result;
}

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initPresetUpdate(api) {
    const { LOG, ctx } = api;
    const stats = presetUpdateStats;

    /** 运行中的一套东西；关着时是 null */
    let run = null;
    let openaiModule = null;

    const guard = (fn) => (...args) => {
        try {
            const r = fn(...args);
            if (r && typeof r.catch === 'function') r.catch(error => console.warn(LOG, 'preset update failed', error));
            return r;
        } catch (error) {
            console.warn(LOG, 'preset update failed', error);
        }
    };

    const pm = () => ctx().getPresetManager?.('openai') ?? null;

    async function loadOpenai() {
        if (!openaiModule) openaiModule = await import(new URL('../../../../openai.js', import.meta.url).href);
        return openaiModule;
    }

    // ---------- 标记 ----------

    function drop(r, reason) {
        const p = r.pending;
        if (!p) return;
        r.pending = null;
        clearInterval(p.poll);
        clearTimeout(p.timer);
        stats.dropped++;
        stats.lastDrop = reason;
    }

    function watch(r, p) {
        p.poll = setInterval(guard(() => {
            if (r.pending !== p || p.stage !== 'handed') return;
            const now = Date.now();
            if (document.querySelector('dialog[open]')) {
                p.sawDialog = true;
                p.dialogGoneAt = 0;
                return;
            }
            if (p.sawDialog) {
                if (!p.dialogGoneAt) p.dialogGoneAt = now;
                else if (now - p.dialogGoneAt >= DIALOG_GONE_MS) drop(r, 'dialog closed without import');
                return;
            }
            if (now - p.handedAt >= NO_DIALOG_MS) drop(r, 'no import');
        }), POLL_MS);
        p.timer = setTimeout(() => { if (r.pending === p) drop(r, 'timeout'); }, TOTAL_MS);
    }

    // ---------- 按钮与文件框 ----------

    function mount(r) {
        const official = document.getElementById(OFFICIAL_BTN);
        if (!official) return false;
        let btn = document.getElementById(BTN_ID);
        if (!btn) {
            btn = document.createElement('div');
            btn.id = BTN_ID;
            btn.className = 'margin0 menu_button menu_button_icon';
            btn.title = T.title;
            btn.setAttribute('role', 'button');
            btn.tabIndex = 0;
            const icon = document.createElement('i');
            icon.className = 'fa-fw fa-solid fa-file-arrow-up';
            btn.append(icon);
            btn.addEventListener('click', r.onButton);
            btn.addEventListener('keydown', r.onButtonKey);
        }
        if (official.nextElementSibling !== btn) official.after(btn);
        let pick = document.getElementById(PICK_ID);
        if (!pick) {
            pick = document.createElement('input');
            pick.type = 'file';
            pick.id = PICK_ID;
            pick.accept = '.json,.settings';
            pick.hidden = true;
            pick.addEventListener('change', r.onPicked);
            pick.addEventListener('cancel', r.onPickCancel);
            btn.after(pick);
        }
        return true;
    }

    function unmount() {
        document.getElementById(BTN_ID)?.remove();
        document.getElementById(PICK_ID)?.remove();
    }

    function onButton(r) {
        const m = pm();
        if (!m) return;
        stats.clicks++;
        drop(r, 'button again');
        const oldName = m.getSelectedPresetName();
        let snapshot = null;
        try {
            const preset = m.getCompletionPresetByName(oldName);
            snapshot = preset ? clone(preset) : null;
        } catch { snapshot = null; }
        let th = null;
        try {
            th = clone(m.readPresetExtensionField({ name: oldName, path: 'tavern_helper' }));
        } catch { th = null; }
        if (!isPlainObject(th)) th = isPlainObject(snapshot?.extensions?.tavern_helper) ? clone(snapshot.extensions.tavern_helper) : null;
        r.picking = { oldName, snapshot, th };
        const pick = document.getElementById(PICK_ID);
        if (!pick) { r.picking = null; return; }
        pick.value = '';
        pick.click();
    }

    function onPicked(r, event) {
        const picking = r.picking;
        r.picking = null;
        const file = event.target?.files?.[0];
        event.target.value = '';
        if (!picking || !file) return;
        const input = document.getElementById(OFFICIAL_INPUT);
        if (!input) return;
        const dt = new DataTransfer();
        dt.items.add(file);
        const p = {
            ...picking,
            file,
            expectName: file.name.replace(/\.[^/.]+$/, ''),
            stage: 'handed',
            handedAt: Date.now(),
            sawDialog: false,
            dialogGoneAt: 0,
            poll: 0,
            timer: 0,
            result: null,
        };
        r.pending = p;
        watch(r, p);
        stats.handed++;
        input.files = dt.files;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // 官方导入按钮被点、或官方文件框收到的不是这次交出去的文件：作废
    function onDocClick(r, event) {
        if (!r.pending) return;
        if (event.target?.closest?.(`#${OFFICIAL_BTN}`)) drop(r, 'official import clicked');
    }
    function onDocInput(r, event) {
        const p = r.pending;
        if (!p || event.target?.id !== OFFICIAL_INPUT) return;
        if (event.target.files?.[0] !== p.file || p.stage !== 'handed') drop(r, 'other file');
    }

    // ---------- 官方事件 ----------

    function onImportReady(r, payload) {
        const p = r.pending;
        if (!p || p.stage !== 'handed') return;
        if (!payload || payload.presetName !== p.expectName || !isPlainObject(payload.data)) {
            drop(r, 'name mismatch');
            return;
        }
        p.stage = 'ready';
        clearInterval(p.poll);
        clearTimeout(p.timer);
        p.timer = setTimeout(() => { if (r.pending === p) drop(r, 'not applied'); }, READY_TO_DONE_MS);
        p.result = carryOver(payload.data, p.th);
        stats.merged++;
        stats.lastMoved = [...p.result.scripts, ...(p.result.variables ? [T.variables] : [])];
    }

    function onPresetChanged(r, payload) {
        const p = r.pending;
        if (!p || p.stage !== 'ready') return;
        if (payload?.apiId !== 'openai') return;
        r.pending = null;
        clearTimeout(p.timer);
        const newName = String(payload.name ?? '');
        // PRESET_CHANGED 是在官方应用预设的那条链里发的；放到下一轮再等它整个结束
        setTimeout(guard(() => finish(r, p, newName)), 0);
    }

    async function finish(r, p, newName) {
        try {
            const { getPresetApplicationPromise } = await loadOpenai();
            if (typeof getPresetApplicationPromise === 'function') await getPresetApplicationPromise();
        } catch (error) {
            console.warn(LOG, 'preset update: openai module unavailable', error);
        }
        if (run !== r) return;
        stats.finished++;
        const moved = [...(p.result?.scripts || []), ...(p.result?.variables ? [T.variables] : [])];
        if (moved.length) toastr.success(T.moved(p.oldName, moved));
        else toastr.info(T.nothing);

        await waitQuiet(r);
        if (run !== r) return;
        if (newName !== p.oldName) await askDelete(r, p.oldName, newName);
        else await askReload(r);
    }

    // 页面上连续 QUIET_MS 没有任何弹窗才返回；最多等 QUIET_CAP_MS
    function waitQuiet(r) {
        return new Promise(resolve => {
            const start = Date.now();
            let calmSince = 0;
            const tick = () => {
                if (run !== r) return resolve();
                const now = Date.now();
                if (document.querySelector(OTHER_POPUPS)) calmSince = 0;
                else if (!calmSince) calmSince = now;
                if ((calmSince && now - calmSince >= QUIET_MS) || now - start >= QUIET_CAP_MS) return resolve();
                setTimeout(tick, POLL_MS);
            };
            tick();
        });
    }

    function body(text, hint) {
        const root = document.createElement('div');
        root.className = 'madeleine-pu';
        const title = document.createElement('div');
        title.className = 'madeleine-pu-title';
        title.textContent = text;
        root.append(title);
        if (hint) {
            const small = document.createElement('div');
            small.className = 'madeleine-pu-hint';
            small.textContent = hint;
            root.append(small);
        }
        return root;
    }

    async function askDelete(r, oldName, newName) {
        const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
        const m = pm();
        if (typeof Popup !== 'function' || !m) return;
        const value = m.findPreset(oldName);
        if (value === undefined || value === 'gui') return;
        const popup = new Popup(body(T.askDelete(oldName), T.askDeleteHint), POPUP_TYPE.CONFIRM, '', {
            okButton: T.deleteOk,
            cancelButton: T.deleteCancel,
        });
        r.popup = popup;
        let result;
        try { result = await popup.show(); } finally { if (r.popup === popup) r.popup = null; }
        if (result !== POPUP_RESULT.AFFIRMATIVE || run !== r) return;
        // deletePreset(name)：只有删的正是选中的那一份时才切换选中；这里选中的是新版，选中不动
        if (m.getSelectedPresetName() !== newName || m.findPreset(oldName) === undefined) return;
        let ok = false;
        try { ok = await m.deletePreset(oldName); } catch (error) { console.warn(LOG, 'preset update: delete failed', error); }
        if (ok) {
            toastr.success(T.deleted(oldName));
            // 和官方删除按钮一样：通知其他扩展、保存设置
            const { eventSource, eventTypes, saveSettingsDebounced } = ctx();
            try { await eventSource.emit(eventTypes.PRESET_DELETED, { apiId: 'openai', name: oldName }); } catch (error) { console.warn(LOG, 'preset update: delete event failed', error); }
            saveSettingsDebounced?.();
        } else {
            toastr.warning(T.deleteFailed(oldName));
        }
    }

    async function askReload(r) {
        const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
        if (typeof Popup !== 'function') return;
        const popup = new Popup(body(T.askReload, T.askReloadHint), POPUP_TYPE.CONFIRM, '', {
            okButton: T.reloadOk,
            cancelButton: T.reloadCancel,
        });
        r.popup = popup;
        let result;
        try { result = await popup.show(); } finally { if (r.popup === popup) r.popup = null; }
        if (result === POPUP_RESULT.AFFIRMATIVE && run === r) location.reload();
    }

    // ---------- 开关 ----------

    function start() {
        if (run) return;
        const r = { handlers: [], dom: [], pending: null, picking: null, popup: null };
        r.onButton = guard(() => onButton(r));
        r.onButtonKey = guard((event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onButton(r); }
        });
        r.onPicked = guard((event) => onPicked(r, event));
        r.onPickCancel = guard(() => { r.picking = null; });
        run = r;
        const { eventSource, eventTypes } = ctx();
        const on = (name, fn) => {
            const type = eventTypes?.[name];
            if (!eventSource || !type) return;
            const h = guard(fn);
            eventSource.on(type, h);
            r.handlers.push([type, h]);
        };
        on('OAI_PRESET_IMPORT_READY', (payload) => onImportReady(r, payload));
        on('PRESET_CHANGED', (payload) => onPresetChanged(r, payload));
        on('APP_READY', () => mount(r));
        const docOn = (type, fn) => {
            const h = guard(fn);
            document.addEventListener(type, h, true);
            r.dom.push([type, h]);
        };
        docOn('click', (event) => onDocClick(r, event));
        docOn('input', (event) => onDocInput(r, event));
        mount(r);
        loadOpenai().catch(error => console.warn(LOG, 'preset update: openai module unavailable', error));
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        drop(r, 'switched off');
        r.picking = null;
        try {
            const { eventSource } = ctx();
            for (const [type, h] of r.handlers) eventSource?.removeListener(type, h);
        } catch (error) {
            console.warn(LOG, 'preset update: events unavailable', error);
        }
        for (const [type, h] of r.dom) document.removeEventListener(type, h, true);
        r.handlers = [];
        r.dom = [];
        unmount();
    }

    const toggleFeature = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'preset update: toggle switch failed', error);
        }
    };
    if (api.isOn('presetUpdate')) toggleFeature(true);
    return toggleFeature;
}
