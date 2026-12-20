// Madeleine · 第十八项：美化绑定配套脚本。
// 给酒馆主题（美化）绑定酒馆助手的脚本：切到该美化时开，切走时关，删美化时询问。
//
// 只用酒馆助手挂在主窗口上的公开接口：
//     window.TavernHelper.getScriptTrees({ type: 'global' })            读全局脚本树（每次都是新拷贝）
//     window.TavernHelper.updateScriptTreesWith(fn, { type: 'global' }) 读出→改→写回
// 「全局脚本」总开关只读 extension_settings.tavern_helper.script.enabled.global，不改它，不碰酒馆助手的界面。
//
// 数据：extension_settings.madeleine.themeScriptsData = { bindings: { [美化名]: { folderId } } }。
// 每个绑定对应全局脚本树里一个文件夹（名字「[美化] 美化名」，id 自己生成）；认文件夹只按 id。
// 文件夹的 enabled 应等于「它的美化就是当前美化」。对齐时先一次写入把该关的关掉，再一次写入把该开的打开。
//
// 对齐的时机只有：启动就绪、SETTINGS_UPDATED 里发现 powerUserSettings.theme 变了、本开关被打开、绑定变化。
// 平时不轮询；用户在酒馆助手里手动改了文件夹开关，不当场改回去。
// 删美化的感知：绑过的美化名不在 #themes 的 option 里，且约 1.5 秒后复查仍不在（option 列表为空时不算）。
// 不替换、不包裹任何官方函数。脚本内容原样存放，一个字不改。

const ROW_ID = 'madeleine_theme_scripts_row';
const BTN_ID = 'madeleine_theme_scripts_btn';
const THEMES = 'themes';
const DELETE_BTN = 'ui-preset-delete-button';
const DATA_KEY = 'themeScriptsData';
const FOLDER_PREFIX = '[美化] ';
const KEEP_FIELDS = ['id', 'name', 'content', 'info', 'button', 'data', 'export_with'];

const RECHECK_MS = 1500;
/** 先停后启：两次写入之间留一小段，让停掉的脚本先收拾完 */
const GAP_MS = 60;
const LOG_MAX = 200;
/** 酒馆助手晚就绪时补查的间隔 */
const LATE_MS = [1000, 2000, 5000, 10000];

const T = {
    hintUnavailable: '需配合「酒馆助手」（Tavern Helper）使用。请点顶栏「扩展」图标 →「管理扩展」确认已安装并启用酒馆助手，刷新网页后即可使用。',
    btnBind: '绑定配套脚本',
    btnOn: (n) => `配套脚本：已开启（${n}）`,
    btnOff: '配套脚本：未生效（总开关未开）',
    panelTitle: (theme) => `为「${theme}」绑定配套脚本`,
    boundTitle: (n) => `已绑定的脚本（${n}）`,
    remove: '移除',
    unbind: '解除绑定',
    importBtn: '导入脚本文件',
    importHint: '刚下载好配套脚本文件（.json）选这个，导入后自动绑定并开启',
    pickBtn: '从已导入的全局脚本里勾选',
    pickHint: '以前已经在酒馆助手里导过这套脚本了？勾选后归入此美化',
    pickNone: '（当前暂无可勾选的全局脚本）',
    pickNote: '仅勾选这套美化专用的脚本（平时需要一直开着的通用脚本不用勾，否则切走美化时也会跟着关掉）。',
    pickOk: '归入此美化',
    cancel: '取消',
    done: '完成',
    foot: (theme) => `绑定的脚本存放在「酒馆助手 → 全局脚本」的「${FOLDER_PREFIX}${theme}」文件夹中，随美化切换自动开关。请勿在酒馆助手中手动开关或改名该文件夹；不想再跟随美化时，请点「解除绑定」。`,
    notScript: '这个文件不是酒馆助手脚本（可能是美化主题或其他文件），请选择作者提供的配套脚本文件（.json）。',
    sameName: (name) => `已有同名脚本「${name}」，要替换旧版吗？`,
    replace: '替换',
    keepBoth: '保留两份',
    boundOn: (theme, n) => `已绑定到「${theme}」并开启（共 ${n} 个脚本）`,
    boundOff: (theme) => `已绑定到「${theme}」，但酒馆助手的「全局脚本」开关未开启，开启后才会生效`,
    masterOff: '配套脚本暂未生效：酒馆助手的「全局脚本」开关尚未打开。请点顶栏「扩展」图标 →「酒馆助手」，打开其中的「全局脚本」开关。',
    writeFailed: '没能写入酒馆助手的全局脚本，请稍后再试',
    askTitle: '一并清理配套脚本？',
    askBody: (theme) => `美化「${theme}」已删除。是否删除该美化绑定的脚本：`,
    askHint: (theme) => `若选择保留，脚本会保持关闭，留在「扩展 → 酒馆助手 → 全局脚本」的「${FOLDER_PREFIX}${theme}」文件夹中。`,
    askKeep: '保留脚本',
    askDelete: '一并删除',
    kept: (theme) => `脚本已保留并关闭（可在「酒馆助手 → 全局脚本」的「${FOLDER_PREFIX}${theme}」文件夹中找到）`,
    deleted: (theme) => `已删除「${theme}」绑定的脚本`,
    unbound: '已解除绑定并关闭脚本（如需长期常驻开启，可前往「酒馆助手 → 全局脚本」手动打开）',
    listNote: '解除绑定只会取消跟随美化自动开关，不会删除脚本（解除后脚本将关闭，保留在酒馆助手的全局脚本中）。',
    listEmpty: '还没有绑定过任何美化脚本。可在「用户设置 → 界面主题」下方添加。',
    current: '当前使用中',
    noScripts: '（文件夹里暂无脚本）',
    tipsTitle: '使用小贴士',
    tips: [
        ['切走美化后画面上还有小组件没退干净？', '大多数配套脚本会自动收起界面；极少数脚本关闭后不会自己清理画面，刷新一下网页就干净了。'],
        ['给美化改了名字或另存为新版本？', '绑定是认美化名字的，改名或另存后不会自动跟过去。先给旧名字的美化点「解除绑定」，再切到新名字的美化，用「从已导入的全局脚本里勾选」把脚本勾回来即可，不用重导文件。'],
        ['一并删除脚本时的个人偏好：', '删除脚本只会移除脚本本身；脚本平时保存在浏览器里的少量个人设置（例如之前在欢迎页或小组件里填过的偏好）无法代为识别清除。'],
    ],
};

const ICON_PLUS = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const ICON_LINK = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_FILE = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * 给测试看的：writes＝脚本树写入次数（只增不减），log＝每次写入的种类和时刻，
 * observers／timers＝此刻挂着的观察器、定时器数，listeners＝此刻挂着的常驻监听名。
 */
export const themeScriptsStats = { writes: 0, aligns: 0, asks: 0, masterToasts: 0, log: [], observers: 0, timers: 0, listeners: [] };

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** 脚本文件合不合格：JSON 对象，type 是 'script'，content 是字符串 */
export function isScriptFile(json) {
    return isPlainObject(json) && json.type === 'script' && typeof json.content === 'string';
}

/** 只取认得的字段；content 原样 */
export function pickScriptFields(json, fallbackName) {
    const out = { type: 'script' };
    for (const k of KEEP_FIELDS) if (json[k] !== undefined) out[k] = json[k];
    if (typeof out.name !== 'string' || !out.name) out.name = String(fallbackName || '');
    out.enabled = true;
    return out;
}

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {{ onToggle: (on: boolean) => void, mountRow: (row: HTMLElement) => void }}
 */
export function initThemeScripts(api) {
    const { LOG, ctx } = api;
    const stats = themeScriptsStats;

    /** 运行中的一套东西；开关关着时是 null */
    let run = null;
    /** 设置栏里自己那一行的节点 */
    let ui = null;
    /** 开着的绑定面板 */
    let panel = null;
    /** 酒馆就绪（APP_READY）之后才读脚本树、才查美化有没有被删 */
    let ready = false;
    /** 所有读改写排成一队，免得互相穿插 */
    let queue = Promise.resolve();

    const guard = (fn) => (...args) => {
        try {
            const r = fn(...args);
            if (r && typeof r.catch === 'function') r.catch(error => console.warn(LOG, 'theme scripts failed', error));
            return r;
        } catch (error) {
            console.warn(LOG, 'theme scripts failed', error);
        }
    };
    const enqueue = (fn) => {
        const next = queue.then(fn);
        queue = next.catch(error => console.warn(LOG, 'theme scripts failed', error));
        return next;
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function button(className, text, iconSvg) {
        const b = el('div', `menu_button ${className}`);
        b.setAttribute('role', 'button');
        b.tabIndex = 0;
        if (iconSvg) {
            const icon = el('span', 'madeleine-ts-icon');
            icon.innerHTML = iconSvg; // 固定的 SVG 常量
            b.append(icon);
        }
        b.append(el('span', 'madeleine-ts-btn-text', text));
        b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
        return b;
    }

    // ---------- 数据 ----------

    function bindings() {
        const s = api.settings();
        if (!isPlainObject(s[DATA_KEY])) s[DATA_KEY] = { bindings: {} };
        if (!isPlainObject(s[DATA_KEY].bindings)) s[DATA_KEY].bindings = {};
        const b = s[DATA_KEY].bindings;
        for (const [name, v] of Object.entries(b)) {
            if (!isPlainObject(v) || typeof v.folderId !== 'string' || !v.folderId) delete b[name];
        }
        return b;
    }

    const helper = () => {
        const th = window.TavernHelper;
        return th && typeof th.getScriptTrees === 'function' && typeof th.updateScriptTreesWith === 'function' ? th : null;
    };
    /** 总开关。酒馆助手还没写过自己的设置时这个值不存在，它的默认是开。 */
    const masterOn = () => ctx().extensionSettings?.tavern_helper?.script?.enabled?.global !== false;
    const themeName = () => String(ctx().powerUserSettings?.theme ?? '');
    const themeOptions = () => [...(document.getElementById(THEMES)?.options ?? [])].map(o => o.value);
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

    function readTree() {
        const th = helper();
        if (!th) return null;
        try {
            const tree = th.getScriptTrees({ type: 'global' });
            return Array.isArray(tree) ? tree : null;
        } catch (error) {
            console.warn(LOG, 'theme scripts: read failed', error);
            return null;
        }
    }

    /** 一次写入。fn 就地改树。返回写完后的树（失败是 null）。 */
    async function writeTree(kind, fn) {
        const th = helper();
        if (!th) return null;
        stats.writes++;
        stats.log.push({ n: stats.writes, kind, t: Math.round(performance.now()) });
        if (stats.log.length > LOG_MAX) stats.log.splice(0, stats.log.length - LOG_MAX);
        try {
            const result = await th.updateScriptTreesWith((tree) => {
                const t = Array.isArray(tree) ? tree : [];
                fn(t);
                return t;
            }, { type: 'global' });
            return Array.isArray(result) ? result : readTree();
        } catch (error) {
            console.warn(LOG, 'theme scripts: write failed', error);
            return null;
        }
    }

    const folderOf = (tree, id) => (Array.isArray(tree) ? tree.find(x => isPlainObject(x) && x.type === 'folder' && x.id === id) : null) ?? null;
    const scriptsIn = (folder) => (Array.isArray(folder?.scripts) ? folder.scripts.filter(isPlainObject) : []);
    function allScriptIds(tree) {
        const ids = new Set();
        for (const item of tree) {
            if (!isPlainObject(item)) continue;
            if (item.type === 'folder') for (const s of scriptsIn(item)) ids.add(s.id);
            else ids.add(item.id);
        }
        return ids;
    }

    /** 绑定里记的文件夹在树里找不到了：悄悄去掉。返回有没有去掉过。 */
    function prune(tree) {
        if (!Array.isArray(tree)) return false;
        const b = bindings();
        let changed = false;
        for (const [name, v] of Object.entries(b)) {
            if (!folderOf(tree, v.folderId)) { delete b[name]; changed = true; }
        }
        if (changed) api.save();
        return changed;
    }

    // ---------- 对齐 ----------

    /** 每个已绑定文件夹的 enabled＝它的美化是不是当前美化。先停后启，没有要改的不写。 */
    async function alignNow() {
        if (!run || !ready || !helper()) return;
        const tree = readTree();
        if (!tree) return;
        stats.aligns++;
        prune(tree);
        const cur = themeName();
        const off = [];
        const on = [];
        for (const [name, v] of Object.entries(bindings())) {
            const f = folderOf(tree, v.folderId);
            if (!f) continue;
            const want = name === cur;
            if (!want && f.enabled !== false) off.push(v.folderId);
            else if (want && f.enabled === false) on.push(v.folderId);
        }
        const set = (ids, value) => (t) => { for (const id of ids) { const f = folderOf(t, id); if (f) f.enabled = value; } };
        if (off.length) await writeTree('off', set(off, false));
        if (off.length && on.length) await sleep(GAP_MS);
        if (on.length) await writeTree('on', set(on, true));
    }
    const align = () => enqueue(async () => { await alignNow(); refreshUi(); });

    // ---------- 主题下方的按钮 ----------

    function state() {
        const tree = readTree();
        if (tree && ready) prune(tree);
        const cur = themeName();
        const b = bindings()[cur];
        const folder = b && tree ? folderOf(tree, b.folderId) : null;
        return { tree, cur, bound: !!folder, n: scriptsIn(folder).length, master: masterOn() };
    }

    function mountButton(r) {
        if (!helper()) { unmountButton(); return; }
        const select = document.getElementById(THEMES);
        const line = select?.parentElement;
        if (!line) return;
        let row = document.getElementById(ROW_ID);
        if (!row) {
            row = el('div', 'madeleine-ts-row');
            row.id = ROW_ID;
            const btn = button('menu_button_icon madeleine-ts-open', '', ICON_PLUS);
            btn.id = BTN_ID;
            btn.addEventListener('click', r.onOpen);
            row.append(btn);
        }
        if (line.nextElementSibling !== row) line.after(row);
        renderButton();
    }
    function unmountButton() {
        document.getElementById(ROW_ID)?.remove();
    }
    function renderButton(st = null) {
        const btn = document.getElementById(BTN_ID);
        if (!btn) return;
        const s = st ?? state();
        const kind = !s.bound ? 'unbound' : (s.master ? 'on' : 'off');
        const text = kind === 'unbound' ? T.btnBind : (kind === 'on' ? T.btnOn(s.n) : T.btnOff);
        const sig = `${kind}|${text}`;
        if (btn.dataset.sig === sig) return;
        btn.dataset.sig = sig;
        btn.dataset.state = kind;
        btn.querySelector('.madeleine-ts-icon').innerHTML = kind === 'unbound' ? ICON_PLUS : ICON_LINK; // 固定的 SVG 常量
        btn.querySelector('.madeleine-ts-btn-text').textContent = text;
    }

    function refreshUi() {
        const st = state();
        renderButton(st);
        renderSettings(st);
        renderPanel(st);
        syncObserver();
    }

    // ---------- 绑定、解绑、移除（都排队，各一次写入） ----------

    function toastBound(theme, tree) {
        const b = bindings()[theme];
        const n = scriptsIn(b ? folderOf(tree, b.folderId) : null).length;
        if (masterOn()) toastr.success(T.boundOn(theme, n));
        else toastr.warning(T.boundOff(theme));
    }

    /**
     * 把脚本放进这个美化的文件夹（没有就建）。
     * @param {string} theme
     * @param {(tree: object[], folder: object) => void} put 就地往 folder.scripts 里放
     */
    async function bindInto(theme, kind, put) {
        const b = bindings();
        const folderId = b[theme]?.folderId || newId();
        const tree = await writeTree(kind, (t) => {
            let folder = folderOf(t, folderId);
            if (!folder) {
                folder = { type: 'folder', id: folderId, name: FOLDER_PREFIX + theme, enabled: true, scripts: [] };
                t.push(folder);
            }
            if (!Array.isArray(folder.scripts)) folder.scripts = [];
            folder.enabled = theme === themeName();
            put(t, folder);
        });
        if (!tree || !folderOf(tree, folderId)) {
            toastr.error(T.writeFailed);
            return false;
        }
        b[theme] = { folderId };
        api.save();
        toastBound(theme, tree);
        return true;
    }

    /**
     * 导入选中的文件。
     * @param {string} theme
     * @param {File[]} files
     */
    async function importFiles(theme, files) {
        const fresh = [];
        let bad = 0;
        for (const file of files) {
            let json = null;
            try { json = JSON.parse(await file.text()); } catch { json = null; }
            if (!isScriptFile(json)) { bad++; continue; }
            fresh.push(pickScriptFields(json, file.name.replace(/\.[^/.]+$/, '')));
        }
        if (bad) toastr.warning(T.notScript);
        if (!fresh.length) return;

        // 和本文件夹里已有脚本同名的，逐个问；一份旧脚本只会被替换一次
        const before = readTree();
        const existing = scriptsIn(folderOf(before, bindings()[theme]?.folderId));
        const taken = new Set();
        for (const s of fresh) {
            const old = existing.find(x => x.name === s.name && !taken.has(x.id));
            if (!old) continue;
            if (await askSameName(s.name)) { s.__replace = old.id; taken.add(old.id); }
        }

        await enqueue(() => bindInto(theme, 'import', (tree, folder) => {
            const ids = allScriptIds(tree);
            for (const s of fresh) {
                const replaceId = s.__replace;
                delete s.__replace;
                const at = replaceId === undefined ? -1 : folder.scripts.findIndex(x => isPlainObject(x) && x.id === replaceId);
                if (at !== -1) {
                    const old = folder.scripts[at];
                    ids.delete(old.id);
                    // 旧脚本的 data 留给新的；新文件自己带了非空 data 就用新的
                    if (!(isPlainObject(s.data) && Object.keys(s.data).length > 0) && old.data !== undefined) s.data = old.data;
                }
                if (typeof s.id !== 'string' || !s.id || ids.has(s.id)) s.id = newId();
                ids.add(s.id);
                if (at !== -1) folder.scripts[at] = s; else folder.scripts.push(s);
            }
        }));
        refreshUi();
    }

    /** 不属于任何已绑定文件夹的全局脚本 */
    function looseScripts(tree) {
        const out = [];
        if (!Array.isArray(tree)) return out;
        const boundIds = new Set(Object.values(bindings()).map(v => v.folderId));
        for (const item of tree) {
            if (!isPlainObject(item)) continue;
            if (item.type === 'folder') {
                if (boundIds.has(item.id)) continue;
                for (const s of scriptsIn(item)) out.push({ id: s.id, label: `${item.name}／${s.name}` });
            } else {
                out.push({ id: item.id, label: String(item.name ?? '') });
            }
        }
        return out;
    }

    /** 把勾选的全局脚本挪进这个美化的文件夹：id、data 不动，enabled 改成 true */
    async function adopt(theme, ids) {
        const want = new Set(ids);
        if (!want.size) return;
        await enqueue(() => bindInto(theme, 'adopt', (tree, folder) => {
            const moved = [];
            for (let i = tree.length - 1; i >= 0; i--) {
                const item = tree[i];
                if (!isPlainObject(item) || item === folder) continue;
                if (item.type === 'folder') {
                    if (!Array.isArray(item.scripts)) continue;
                    for (let j = item.scripts.length - 1; j >= 0; j--) {
                        if (want.has(item.scripts[j]?.id)) moved.unshift(...item.scripts.splice(j, 1));
                    }
                } else if (want.has(item.id)) {
                    moved.unshift(...tree.splice(i, 1));
                }
            }
            for (const s of moved) { s.enabled = true; folder.scripts.push(s); }
            // 解除绑定后留下的旧文件夹，脚本被勾回来就空了：带本扩展前缀、没有绑定、已经空了的一起去掉
            const boundIds = new Set(Object.values(bindings()).map(v => v.folderId));
            for (let i = tree.length - 1; i >= 0; i--) {
                const item = tree[i];
                if (!isPlainObject(item) || item === folder || item.type !== 'folder') continue;
                if (boundIds.has(item.id) || scriptsIn(item).length > 0) continue;
                if (typeof item.name === 'string' && item.name.startsWith(FOLDER_PREFIX)) tree.splice(i, 1);
            }
        }));
        refreshUi();
    }

    /** 单个移除：挪回全局脚本根部并关掉。文件夹因此空了的话，连文件夹和绑定一起去掉。 */
    async function removeOne(theme, scriptId) {
        await enqueue(async () => {
            const b = bindings();
            const folderId = b[theme]?.folderId;
            if (!folderId) return;
            let emptied = false;
            const tree = await writeTree('remove', (t) => {
                const folder = folderOf(t, folderId);
                if (!folder || !Array.isArray(folder.scripts)) return;
                const at = folder.scripts.findIndex(x => isPlainObject(x) && x.id === scriptId);
                if (at === -1) return;
                const [s] = folder.scripts.splice(at, 1);
                s.enabled = false;
                t.push(s);
                if (folder.scripts.length === 0) {
                    t.splice(t.indexOf(folder), 1);
                    emptied = true;
                }
            });
            if (!tree) { toastr.error(T.writeFailed); return; }
            if (emptied) { delete b[theme]; api.save(); }
        });
        refreshUi();
    }

    /** 解除绑定：文件夹关掉、留着，去掉绑定 */
    async function unbind(theme, { silent = false } = {}) {
        await enqueue(async () => {
            const b = bindings();
            const folderId = b[theme]?.folderId;
            if (!folderId) return;
            const folder = folderOf(readTree(), folderId);
            if (folder && folder.enabled !== false) {
                const tree = await writeTree('unbind', (t) => { const f = folderOf(t, folderId); if (f) f.enabled = false; });
                if (!tree) { toastr.error(T.writeFailed); return; }
            }
            delete b[theme];
            api.save();
            if (!silent) toastr.info(T.unbound);
        });
        refreshUi();
    }

    // ---------- 弹窗 ----------

    function popupApi() {
        const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
        return typeof Popup === 'function' ? { Popup, POPUP_TYPE, POPUP_RESULT } : null;
    }

    /** @returns {Promise<boolean>} true＝替换，false＝保留两份 */
    async function askSameName(name) {
        const p = popupApi();
        if (!p) return false;
        const root = el('div', 'madeleine-ts');
        root.append(el('div', 'madeleine-ts-title', T.sameName(name)));
        const result = await new p.Popup(root, p.POPUP_TYPE.CONFIRM, '', { okButton: T.replace, cancelButton: T.keepBoth }).show();
        return result === p.POPUP_RESULT.AFFIRMATIVE;
    }

    async function openPick(theme) {
        const p = popupApi();
        if (!p) return;
        const list = looseScripts(readTree());
        if (!list.length) return;
        const root = el('div', 'madeleine-ts madeleine-ts-pick');
        root.append(el('div', 'madeleine-ts-title', T.pickBtn), el('small', 'madeleine-ts-note', T.pickNote));
        const box = el('div', 'madeleine-ts-pick-list');
        for (const item of list) {
            const label = el('label', 'checkbox_label madeleine-ts-pick-row');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.value = item.id;
            label.append(input, el('span', 'madeleine-ts-pick-name', item.label));
            box.append(label);
        }
        root.append(box);
        const result = await new p.Popup(root, p.POPUP_TYPE.CONFIRM, '', {
            okButton: T.pickOk, cancelButton: T.cancel, leftAlign: true, allowVerticalScrolling: true,
        }).show();
        if (result !== p.POPUP_RESULT.AFFIRMATIVE) return;
        const ids = [...box.querySelectorAll('input:checked')].map(i => i.value);
        await adopt(theme, ids);
    }

    function renderPanel(st = null) {
        if (!panel) return;
        const s = st ?? state();
        const theme = panel.theme;
        const b = bindings()[theme];
        const folder = b && s.tree ? folderOf(s.tree, b.folderId) : null;
        const scripts = scriptsIn(folder);
        const loose = looseScripts(s.tree);
        const sig = JSON.stringify([scripts.map(x => [x.id, x.name]), !!folder, loose.length > 0]);
        if (panel.root.dataset.sig === sig) return;
        panel.root.dataset.sig = sig;

        const parts = [el('div', 'madeleine-ts-title', T.panelTitle(theme))];
        if (folder) {
            const bound = el('div', 'madeleine-ts-bound');
            const head = el('div', 'madeleine-ts-bound-head');
            const unbindBtn = button('madeleine-ts-small madeleine-ts-unbind', T.unbind);
            unbindBtn.addEventListener('click', guard(() => unbind(theme)));
            head.append(el('span', 'madeleine-ts-bound-title', T.boundTitle(scripts.length)), unbindBtn);
            bound.append(head);
            for (const sc of scripts) {
                const line = el('div', 'madeleine-ts-item');
                line.dataset.id = sc.id;
                const rm = button('madeleine-ts-small madeleine-ts-remove', T.remove);
                rm.addEventListener('click', guard(() => removeOne(theme, sc.id)));
                line.append(el('span', 'madeleine-ts-item-name', String(sc.name ?? '')), rm);
                bound.append(line);
            }
            parts.push(bound);
        }
        const actions = el('div', 'madeleine-ts-actions');
        const importBtn = button('menu_button_icon madeleine-ts-import', T.importBtn, ICON_FILE);
        importBtn.addEventListener('click', guard(() => { panel.file.value = ''; panel.file.click(); }));
        const pickBtn = button('madeleine-ts-pick-open', T.pickBtn);
        const none = loose.length === 0;
        pickBtn.classList.toggle('disabled', none);
        pickBtn.setAttribute('aria-disabled', none ? 'true' : 'false');
        pickBtn.addEventListener('click', guard(() => { if (!pickBtn.classList.contains('disabled')) return openPick(theme); }));
        actions.append(
            importBtn, el('small', 'madeleine-ts-note madeleine-ts-import-hint', T.importHint),
            pickBtn, el('small', 'madeleine-ts-note madeleine-ts-pick-hint', none ? T.pickNone : T.pickHint),
        );
        parts.push(actions, el('small', 'madeleine-ts-note madeleine-ts-foot', T.foot(theme)), panel.file);
        panel.root.replaceChildren(...parts);
    }

    async function openPanel() {
        const p = popupApi();
        if (!p || !helper() || panel) return;
        const theme = themeName();
        if (!theme) return;
        const root = el('div', 'madeleine-ts madeleine-ts-panel');
        const file = document.createElement('input');
        file.type = 'file';
        file.accept = '.json,application/json';
        file.multiple = true;
        file.hidden = true;
        file.className = 'madeleine-ts-file';
        file.addEventListener('change', guard(async () => {
            const files = [...(file.files ?? [])];
            file.value = '';
            if (files.length) await importFiles(theme, files);
        }));
        panel = { theme, root, file };
        renderPanel();
        try {
            await new p.Popup(root, p.POPUP_TYPE.TEXT, '', { okButton: T.done, leftAlign: true, allowVerticalScrolling: true }).show();
        } finally {
            panel = null;
        }
    }

    // ---------- 删美化 ----------

    /** 绑过的美化名不在 option 里了：记下，约 1.5 秒后复查仍不在才问 */
    function checkDeleted(r) {
        if (run !== r || !ready || !helper()) return;
        const options = themeOptions();
        if (!options.length) return;
        const have = new Set(options);
        for (const name of Object.keys(bindings())) {
            if (have.has(name) || r.suspects.has(name)) continue;
            stats.timers++;
            const timer = setTimeout(guard(() => {
                stats.timers--;
                r.suspects.delete(name);
                if (run !== r) return;
                const now = themeOptions();
                if (!now.length || now.includes(name) || !bindings()[name]) return;
                r.asking = r.asking.then(() => askDeleted(r, name)).catch(error => console.warn(LOG, 'theme scripts: ask failed', error));
            }), RECHECK_MS);
            r.suspects.set(name, timer);
        }
    }

    async function askDeleted(r, theme) {
        if (run !== r || themeOptions().includes(theme)) return;
        const b = bindings();
        const folderId = b[theme]?.folderId;
        if (!folderId) return;
        const folder = folderOf(readTree(), folderId);
        if (!folder) { prune(readTree()); refreshUi(); return; }
        const scripts = scriptsIn(folder);
        const dropFolder = () => enqueue(async () => {
            const tree = await writeTree('delete', (t) => { const i = t.findIndex(x => isPlainObject(x) && x.type === 'folder' && x.id === folderId); if (i !== -1) t.splice(i, 1); });
            if (!tree) { toastr.error(T.writeFailed); return false; }
            delete b[theme];
            api.save();
            return true;
        });
        // 文件夹里已经没有脚本：没什么可问的，空文件夹和绑定一起去掉
        if (!scripts.length) { await dropFolder(); refreshUi(); return; }
        const p = popupApi();
        if (!p) return;
        const root = el('div', 'madeleine-ts madeleine-ts-ask');
        root.append(el('div', 'madeleine-ts-title', T.askTitle), el('div', 'madeleine-ts-ask-body', T.askBody(theme)));
        const list = el('div', 'madeleine-ts-ask-list');
        for (const s of scripts) list.append(el('div', 'madeleine-ts-ask-item', String(s.name ?? '')));
        root.append(list, el('small', 'madeleine-ts-note madeleine-ts-ask-hint', T.askHint(theme)));
        stats.asks++;
        // 官方的「确定」键自带警示底色，所以两个键都用自定义按钮：「保留脚本」是默认键（回车、初始焦点），
        // 关闭、Esc 以及其余任何结果都算保留；只有点了「一并删除」才删。
        const result = await new p.Popup(root, p.POPUP_TYPE.CONFIRM, '', {
            okButton: false,
            cancelButton: false,
            leftAlign: true,
            allowVerticalScrolling: true,
            defaultResult: p.POPUP_RESULT.CUSTOM2,
            customButtons: [
                { text: T.askKeep, result: p.POPUP_RESULT.CUSTOM2, classes: ['madeleine-ts-keep'], appendAtEnd: true },
                { text: T.askDelete, result: p.POPUP_RESULT.CUSTOM1, classes: ['red_button', 'madeleine-ts-danger'], appendAtEnd: true },
            ],
        }).show();
        if (!bindings()[theme]) { refreshUi(); return; }
        if (result === p.POPUP_RESULT.CUSTOM1) {
            if (await dropFolder()) toastr.success(T.deleted(theme));
        } else {
            await unbind(theme, { silent: true });
            if (!bindings()[theme]) toastr.info(T.kept(theme));
        }
        refreshUi();
    }

    /** 只在有绑定时盯 #themes 的子节点（option 增删） */
    function syncObserver() {
        const r = run;
        const need = !!r && ready && !!helper() && Object.keys(bindings()).length > 0;
        if (need && !r.mo) {
            const select = document.getElementById(THEMES);
            if (!select) return;
            r.mo = new MutationObserver(guard(() => checkDeleted(r)));
            r.mo.observe(select, { childList: true });
            stats.observers++;
        } else if (!need && r?.mo) {
            r.mo.disconnect();
            r.mo = null;
            stats.observers--;
        }
    }

    // ---------- 官方事件 ----------

    function onSettingsUpdated(r) {
        if (run !== r || !ready) return;
        // 酒馆助手在补查结束之后才出现：下一次设置保存时把按钮补上
        if (helper() && !document.getElementById(BTN_ID)) {
            if (r.lateTimer) { clearTimeout(r.lateTimer); r.lateTimer = 0; stats.timers--; }
            mountButton(r);
            align();
        }
        const cur = themeName();
        if (cur !== r.lastTheme) {
            r.lastTheme = cur;
            enqueue(async () => {
                await alignNow();
                refreshUi();
                // 切换时不出提示；只有切到绑了脚本的美化而总开关关着时说一次
                if (run === r && helper() && bindings()[cur] && !masterOn()) {
                    stats.masterToasts++;
                    toastr.warning(T.masterOff);
                }
            });
        } else {
            refreshUi();
        }
        checkDeleted(r);
    }

    function onReady(r) {
        if (run !== r) return;
        ready = true;
        r.lastTheme = themeName();
        mountButton(r);
        const del = document.getElementById(DELETE_BTN);
        if (del && !r.deleteBtn) {
            del.addEventListener('click', r.onDeleteClick);
            r.deleteBtn = del;
            stats.listeners.push(`#${DELETE_BTN} click`);
        }
        renderUnavailable();
        align();
        checkDeleted(r);
        // 酒馆助手比我们晚就绪时，按钮这会儿挂不上：隔一会儿补查几次，挂上就停
        if (!helper()) lateMount(r, 0);
    }

    function lateMount(r, i) {
        if (i >= LATE_MS.length) return;
        stats.timers++;
        r.lateTimer = setTimeout(guard(() => {
            stats.timers--;
            r.lateTimer = 0;
            if (run !== r) return;
            if (!helper()) { lateMount(r, i + 1); return; }
            mountButton(r);
            renderUnavailable();
            align();
            checkDeleted(r);
        }), LATE_MS[i]);
    }

    // ---------- 开关 ----------

    function start() {
        if (run) return;
        const r = { handlers: [], lastTheme: themeName(), suspects: new Map(), asking: Promise.resolve(), mo: null, deleteBtn: null, lateTimer: 0 };
        r.onOpen = guard(() => openPanel());
        r.onDeleteClick = guard(() => checkDeleted(r));
        run = r;
        const { eventSource, eventTypes } = ctx();
        const on = (name, fn) => {
            const type = eventTypes?.[name];
            if (!eventSource || !type) return;
            const h = guard(fn);
            eventSource.on(type, h);
            r.handlers.push([type, h]);
            stats.listeners.push(name);
        };
        on('SETTINGS_UPDATED', () => onSettingsUpdated(r));
        // APP_READY 发过之后再登记的监听会被酒馆当场补调一次：开关是后来才打开的，也就当场对齐一次
        on('APP_READY', () => onReady(r));
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        try {
            const { eventSource } = ctx();
            for (const [type, h] of r.handlers) eventSource?.removeListener(type, h);
        } catch (error) {
            console.warn(LOG, 'theme scripts: events unavailable', error);
        }
        r.handlers = [];
        r.deleteBtn?.removeEventListener('click', r.onDeleteClick);
        r.deleteBtn = null;
        stats.listeners.length = 0;
        if (r.lateTimer) { clearTimeout(r.lateTimer); r.lateTimer = 0; stats.timers--; }
        for (const timer of r.suspects.values()) { clearTimeout(timer); stats.timers--; }
        r.suspects.clear();
        if (r.mo) { r.mo.disconnect(); r.mo = null; stats.observers--; }
        unmountButton();
        renderSettings();
    }

    // ---------- 设置栏：清单 ----------

    function mountRow(row) {
        const extra = el('div', 'madeleine-ts-extra');
        const warn = el('div', 'madeleine-ts-warn', T.masterOff);
        const note = el('small', 'madeleine-ts-note madeleine-ts-list-note', T.listNote);
        const list = el('div', 'madeleine-ts-list');
        list.addEventListener('click', guard((e) => {
            const btn = e.target.closest?.('.madeleine-ts-list-unbind');
            if (btn) return unbind(btn.dataset.theme);
        }));
        const empty = el('small', 'madeleine-ts-note madeleine-ts-empty', T.listEmpty);
        const tips = el('div', 'madeleine-ts-tips');
        tips.append(el('div', 'madeleine-ts-tips-title', T.tipsTitle));
        const ul = el('ul', 'madeleine-ts-tips-list');
        for (const [head, text] of T.tips) {
            const li = el('li', 'madeleine-ts-tip');
            li.append(el('b', '', head), document.createTextNode(text));
            ul.append(li);
        }
        tips.append(ul);
        extra.append(warn, note, list, empty, tips);
        row.append(extra);
        const hint = row.querySelector(':scope > .madeleine-setting-hint');
        ui = { row, extra, warn, note, list, empty, input: row.querySelector('input[type="checkbox"]'), hint, hintText: hint?.textContent ?? '' };
        renderUnavailable();
        renderSettings();
    }

    /** 没检测到酒馆助手：开关置灰、说明换掉、清单不显示 */
    function renderUnavailable() {
        if (!ui) return;
        const ok = !!helper();
        ui.row.classList.toggle('madeleine-ts-unavailable', !ok);
        if (ui.input) ui.input.disabled = !ok;
        if (ui.hint) {
            const text = ok ? ui.hintText : T.hintUnavailable;
            if (ui.hint.textContent !== text) ui.hint.textContent = text;
        }
        ui.extra.hidden = !ok;
    }

    function renderSettings(st = null) {
        if (!ui) return;
        renderUnavailable();
        if (!helper()) return;
        const s = st ?? state();
        const b = bindings();
        const items = Object.keys(b).map((name) => {
            const names = scriptsIn(folderOf(s.tree, b[name].folderId)).map(x => String(x.name ?? ''));
            return { name, names, current: name === s.cur };
        });
        ui.warn.hidden = !(items.length > 0 && !s.master);
        ui.note.hidden = items.length === 0;
        ui.empty.hidden = items.length > 0;
        const sig = JSON.stringify(items);
        if (ui.list.dataset.sig === sig) return;
        ui.list.dataset.sig = sig;
        ui.list.replaceChildren(...items.map((it) => {
            const item = el('div', 'madeleine-ts-list-item');
            item.dataset.theme = it.name;
            const main = el('div', 'madeleine-ts-list-main');
            const head = el('div', 'madeleine-ts-list-head');
            head.append(el('span', 'madeleine-ts-list-name', it.name));
            if (it.current) head.append(el('span', 'madeleine-ts-tag', T.current));
            main.append(head, el('small', 'madeleine-ts-note madeleine-ts-list-scripts', it.names.length ? it.names.join('、') : T.noScripts));
            const btn = button('madeleine-ts-small madeleine-ts-list-unbind', T.unbind);
            btn.dataset.theme = it.name;
            item.append(main, btn);
            return item;
        }));
    }

    // 酒馆就绪这件事和开关无关：关着开关启动、之后再打开时要知道已经就绪
    try {
        const { eventSource, eventTypes } = ctx();
        if (eventSource && eventTypes?.APP_READY) {
            eventSource.on(eventTypes.APP_READY, guard(() => {
                ready = true;
                renderSettings();
            }));
            // 开关关着时不对齐、不查删除，但设置栏的清单还看得到：设置保存后把它刷新一下（「当前使用中」的标签、脚本名）
            if (eventTypes.SETTINGS_UPDATED) {
                eventSource.on(eventTypes.SETTINGS_UPDATED, guard(() => { if (!run && ready) renderSettings(); }));
            }
        }
    } catch (error) {
        console.warn(LOG, 'theme scripts: events unavailable', error);
    }

    const onToggle = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'theme scripts: toggle switch failed', error);
        }
    };
    if (api.isOn('themeScripts')) onToggle(true);
    return { onToggle, mountRow };
}
