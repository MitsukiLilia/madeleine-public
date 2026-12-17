// Madeleine — 在酒馆欢迎页上按角色找回旧聊天。
// 只读：不改、不删、不新建聊天文件（「开新聊天」走酒馆原生函数）。
// 所有用户内容（角色名、存档名、最后一句）都用 textContent 插入。

const LOG = '[Madeleine]';
const TAB_KEY = 'madeleine:tab';
const BATCH_SIZE = 5;
const HIT_LIMIT = 30;
const TOOLS_THRESHOLD = 10;
const WALL_LIMIT = 9;          // 墙上先摆最近聊过的几个，其余点「更多」
const TABS = ['chars', 'groups', 'recent'];

const ICONS = {
    close: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
};

const ctx = () => SillyTavern.getContext();

/** 酒馆 script.js / group-chats.js 的模块命名空间（context 上没有的几个函数从这里取，取不到就降级） */
let coreNs = null;
let groupNs = null;
/** src/settings.js 交回来的东西（目前只有「直接打开」的入口）；没加载成就是 null */
let extras = null;

const state = {
    tab: readTab(),
    query: '',
    /** @type {Map<string, number>} avatar → 存档数 */
    counts: new Map(),
    /** @type {Map<string, string[]>} avatar → 文件名列表（simple 接口） */
    simple: new Map(),
    /** @type {Map<string, any[]>} avatar → 聊天详情 */
    details: new Map(),
    /** @type {Map<string, any[]>} 群聊 id → 聊天详情 */
    groupDetails: new Map(),
    mountToken: 0,
    /** @type {HTMLElement|null} */ panel: null,
    /** @type {HTMLElement|null} */ root: null,
    /** @type {MutationObserver|null} */ observer: null,
    countTimer: 0,
    searchTimer: 0,
    sheet: null,
    sort: 'time',
    hideShort: false,
    busy: false,
    lastActive: null,
    /** 「更多」展开了没有（按页签记，只在本次页面里） */
    expanded: { chars: false, groups: false },
};

// ---------- 小工具 ----------

function readTab() {
    try {
        const v = localStorage.getItem(TAB_KEY);
        return TABS.includes(v) ? v : 'chars';
    } catch {
        return 'chars';
    }
}

function saveTab(tab) {
    try { localStorage.setItem(TAB_KEY, tab); } catch { /* 无痕模式等 */ }
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
}

function icon(name) {
    const span = el('span', 'madeleine-icon');
    span.innerHTML = ICONS[name]; // 固定的 SVG 常量，不含用户内容
    return span;
}

function idle() {
    return new Promise((resolve) => {
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(() => resolve(), { timeout: 400 });
        } else {
            state.countTimer = window.setTimeout(resolve, 30);
        }
    });
}

function getCharacters() {
    return Array.isArray(ctx().characters) ? ctx().characters : [];
}

function getGroups() {
    return Array.isArray(ctx().groups) ? ctx().groups : [];
}

function thumb(avatar) {
    return ctx().getThumbnailUrl('avatar', avatar);
}

function lastChatValue(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function stripExt(fileName) {
    return String(fileName || '').replace(/\.jsonl$/i, '');
}

function initialOf(name) {
    const s = String(name || '').trim();
    return s ? Array.from(s)[0] : '?';
}

function isGenerating() {
    return Boolean(coreNs?.is_send_press || groupNs?.is_group_generating);
}

// ---------- 标题、时间、最后一句 ----------

const DATE_SRC = '(\\d{4})-(\\d{1,2})-(\\d{1,2})\\s*@\\s*(\\d{1,2})h\\s*(\\d{1,2})m\\s*(\\d{1,2})s(?:\\s*\\d{1,3}\\s*ms)?';
const DATE_ONLY_RE = new RegExp(`^${DATE_SRC}$`);
const DATE_ANY_RE = new RegExp(DATE_SRC, 'g');
const DATE_FIND_RE = new RegExp(DATE_SRC);

const pad = (n) => String(n).padStart(2, '0');

function readableStamp(y, mo, d, h, mi) {
    return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}`;
}

/**
 * 把存档文件名变成给人看的标题。
 * @returns {{ title: string, kind: 'default'|'renamed'|'branch' }}
 */
function describeTitle(fileId, ownerName) {
    let raw = String(fileId || '');
    const prefix = ownerName ? `${ownerName} - ` : '';
    if (prefix && raw.startsWith(prefix) && raw.length > prefix.length) {
        raw = raw.slice(prefix.length);
    }
    raw = raw.trim();
    let kind = 'renamed';
    if (/Branch #\d+/i.test(raw)) kind = 'branch';
    else if (DATE_ONLY_RE.test(raw)) kind = 'default';
    const title = raw.replace(DATE_ANY_RE, (_m, y, mo, d, h, mi) => readableStamp(y, mo, d, h, mi));
    return { title: title || String(fileId || ''), kind };
}

function dateFromFileName(fileId) {
    const m = String(fileId || '').match(DATE_FIND_RE);
    if (!m) return null;
    const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
    return Number.isNaN(date.getTime()) ? null : date;
}

function toDate(value, fileId) {
    if (value !== undefined && value !== null && value !== '') {
        try {
            const m = ctx().timestampToMoment?.(value);
            if (m && typeof m.isValid === 'function' && m.isValid()) {
                const d = m.toDate();
                if (d.getFullYear() > 1980) return d;
            }
        } catch { /* 落到下面 */ }
        const n = typeof value === 'number' ? value : Date.parse(String(value));
        if (Number.isFinite(n) && n > 0) {
            const d = new Date(n);
            if (d.getFullYear() > 1980) return d;
        }
    }
    return dateFromFileName(fileId);
}

function formatWhen(date) {
    if (!date) return '';
    const now = new Date();
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOf(now) - startOf(date)) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 7) return `${days} 天前`;
    const md = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return date.getFullYear() === now.getFullYear() ? md : `${date.getFullYear()}-${md}`;
}

const BLOCK_TAGS = ['thinking', 'think', 'thought', 'draft', 'details', 'style', 'script'];
const SERVER_PLACEHOLDERS = new Set(['[The chat is empty]', '[The message is empty]']);

/** 最后一句：剥掉思维链块、样式脚本、HTML、代码围栏，只留正文。 */
function cleanPreview(input) {
    let s = String(input ?? '');
    if (SERVER_PLACEHOLDERS.has(s.trim())) return '';
    for (const tag of BLOCK_TAGS) {
        // 成对的块
        s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}\\s*>`, 'gi'), ' ');
        // 开头标签在预填里没存下来、只剩闭合标签：闭合标签之前都是残块
        s = s.replace(new RegExp(`^[\\s\\S]*?</${tag}\\s*>`, 'i'), ' ');
        // 有开头没闭合：一直到结尾都是残块
        s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, 'i'), ' ');
    }
    // 代码围栏（状态栏源码等）整块去掉，没闭合的到结尾为止
    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/```[\s\S]*$/, ' ');
    s = s.replace(/<!--[\s\S]*?-->/g, ' ');
    // 其余标签：交给惰性文档解析，顺便解开 &amp; 之类的实体（不执行脚本、不加载图片）
    if (/[<&]/.test(s)) {
        try {
            const doc = new DOMParser().parseFromString(`<body>${s}</body>`, 'text/html');
            s = doc.body.textContent || '';
        } catch {
            s = s.replace(/<[^>]*>/g, ' ');
        }
    }
    return s.replace(/\s+/g, ' ').trim();
}

// ---------- 数据 ----------

async function postJson(url, body) {
    const res = await fetch(url, {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return res.json();
}

async function fetchSimple(avatar) {
    try {
        const data = await postJson('/api/characters/chats', { avatar_url: avatar, simple: true });
        const files = Array.isArray(data) ? data.map(x => x?.file_name).filter(Boolean) : [];
        state.simple.set(avatar, files);
        state.counts.set(avatar, files.length);
    } catch (error) {
        console.warn(LOG, 'count failed', avatar, error);
    }
}

async function fetchDetails(avatar) {
    if (state.details.has(avatar)) return state.details.get(avatar);
    const data = await postJson('/api/characters/chats', { avatar_url: avatar });
    const list = Array.isArray(data) ? data.filter(x => x && x.file_name) : [];
    state.details.set(avatar, list);
    state.simple.set(avatar, list.map(x => x.file_name));
    state.counts.set(avatar, list.length);
    return list;
}

async function fetchGroupDetails(group) {
    if (state.groupDetails.has(group.id)) return state.groupDetails.get(group.id);
    const ids = Array.isArray(group.chats) ? [...group.chats] : [];
    const out = [];
    for (let i = 0; i < ids.length; i += 6) {
        const batch = ids.slice(i, i + 6);
        const results = await Promise.all(batch.map(async (id) => {
            try {
                const info = await postJson('/api/chats/group/info', { id });
                if (info && info.file_name) return { ...info, file_id: id };
            } catch (error) {
                console.warn(LOG, 'group chat info failed', id, error);
            }
            return { file_name: `${id}.jsonl`, file_id: id, failed: true };
        }));
        out.push(...results);
    }
    state.groupDetails.set(group.id, out);
    return out;
}

function invalidateAvatar(avatar) {
    if (!avatar) return;
    state.counts.delete(avatar);
    state.simple.delete(avatar);
    state.details.delete(avatar);
}

function invalidateAll() {
    state.counts.clear();
    state.simple.clear();
    state.details.clear();
    state.groupDetails.clear();
}

function currentEntity() {
    const c = ctx();
    if (c.groupId) return { group: String(c.groupId) };
    const ch = c.characterId !== undefined ? c.characters?.[c.characterId] : null;
    return ch ? { avatar: ch.avatar } : null;
}

function invalidateEntity(entity) {
    if (!entity) return;
    if (entity.avatar) invalidateAvatar(entity.avatar);
    if (entity.group) state.groupDetails.delete(entity.group);
}

function sortedCharacters() {
    return getCharacters()
        .map((ch, index) => ({ ch, index }))
        .filter(x => x.ch && x.ch.avatar)
        .sort((a, b) => {
            const da = lastChatValue(a.ch.date_last_chat);
            const db = lastChatValue(b.ch.date_last_chat);
            if (da && db) return db - da;
            if (da) return -1;
            if (db) return 1;
            return String(a.ch.name || '').localeCompare(String(b.ch.name || ''));
        });
}

/** 聊过的才上墙：最近聊天时间为 0 的（从没聊过），或者已经数出来存档是 0 的，不摆。搜索时仍然找得到。 */
function hasChatted(ch) {
    if (!lastChatValue(ch?.date_last_chat)) return false;
    return state.counts.get(ch.avatar) !== 0;
}

function groupHasChatted(g) {
    return Boolean(lastChatValue(g?.date_last_chat)) || (Array.isArray(g?.chats) && g.chats.length > 0);
}

/** 墙＋「更多」按钮 */
function limitedWall(items, kind, toCard) {
    const frag = document.createDocumentFragment();
    const open = state.expanded[kind];
    const shown = open ? items : items.slice(0, WALL_LIMIT);
    frag.append(wall(shown.map(toCard)));
    if (items.length > WALL_LIMIT) {
        const rest = items.length - WALL_LIMIT;
        const btn = el('button', 'madeleine-more', open ? '收起' : `更多（还有 ${rest} 个）`);
        btn.type = 'button';
        btn.dataset.kind = kind;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        frag.append(btn);
    }
    return frag;
}

function sortedGroups() {
    return [...getGroups()].filter(g => g && g.id).sort((a, b) => {
        const da = lastChatValue(a.date_last_chat);
        const db = lastChatValue(b.date_last_chat);
        if (da && db) return db - da;
        if (da) return -1;
        if (db) return 1;
        return String(a.name || '').localeCompare(String(b.name || ''));
    });
}

// ---------- 存档数（后台分批） ----------

async function runCounts() {
    const token = state.mountToken;
    const pending = sortedCharacters().filter(x => lastChatValue(x.ch.date_last_chat)).map(x => x.ch.avatar).filter(a => !state.counts.has(a));
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
        if (token !== state.mountToken || !state.root) return;
        const batch = pending.slice(i, i + BATCH_SIZE).filter(a => !state.counts.has(a));
        await Promise.all(batch.map(fetchSimple));
        if (token !== state.mountToken || !state.root) return;
        batch.forEach(updateBadge);
        await idle();
    }
}

function updateBadge(avatar) {
    if (!state.root) return;
    const count = state.counts.get(avatar);
    state.root.querySelectorAll(`.madeleine-card[data-is-group="false"][data-avatar="${CSS.escape(avatar)}"]`).forEach((card) => {
        card.dataset.chatCount = count === undefined ? '' : String(count);
        const badge = card.querySelector('.madeleine-card-badge');
        if (badge) badge.textContent = count === undefined ? '' : String(count);
    });
}

// ---------- 卡片 ----------

function buildCollage(avatars, className) {
    const box = el('div', className);
    box.dataset.count = String(avatars.length);
    for (const a of avatars) {
        const img = el('img', 'madeleine-collage-img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.src = thumb(a);
        img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
        box.append(img);
    }
    return box;
}

function groupMemberAvatars(group, limit = 4) {
    const chars = getCharacters();
    const out = [];
    for (const m of Array.isArray(group.members) ? group.members : []) {
        if (chars.some(c => c.avatar === m) && m !== 'none') out.push(m);
        if (out.length >= limit) break;
    }
    return out;
}

function groupHasOwnAvatar(group) {
    const u = String(group.avatar_url || '');
    return /^(data:image\/|\/|https?:\/\/|img\/|thumbnail\?|user\/)/i.test(u);
}

function buildMedia(entity, className) {
    const media = el('div', className);
    media.dataset.initial = initialOf(entity.name);
    if (entity.isGroup) {
        const group = entity.group;
        if (groupHasOwnAvatar(group)) {
            const img = el('img', 'madeleine-card-avatar');
            img.alt = '';
            img.loading = 'lazy';
            img.src = group.avatar_url;
            img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
            media.append(img);
        } else {
            const members = groupMemberAvatars(group);
            if (members.length) media.append(buildCollage(members, 'madeleine-collage'));
        }
    } else {
        const img = el('img', 'madeleine-card-avatar');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.src = thumb(entity.avatar);
        img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
        media.append(img);
    }
    return media;
}

function charCard(ch, charIndex, pos) {
    const card = el('div', 'madeleine-card');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.dataset.avatar = ch.avatar;
    card.dataset.index = String(pos);
    card.dataset.charId = String(charIndex);
    card.dataset.isGroup = 'false';
    const count = state.counts.get(ch.avatar);
    card.dataset.chatCount = count === undefined ? '' : String(count);
    card.title = ch.name || '';
    card.append(
        buildMedia({ name: ch.name, avatar: ch.avatar }, 'madeleine-card-media'),
        el('span', 'madeleine-card-badge', count === undefined ? '' : count),
        el('div', 'madeleine-card-name', ch.name || ch.avatar),
    );
    return card;
}

function groupCard(group, pos) {
    const card = el('div', 'madeleine-card');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.dataset.groupId = String(group.id);
    card.dataset.avatar = '';
    card.dataset.index = String(pos);
    card.dataset.isGroup = 'true';
    const count = Array.isArray(group.chats) ? group.chats.length : 0;
    card.dataset.chatCount = String(count);
    card.title = group.name || '';
    card.append(
        buildMedia({ name: group.name, isGroup: true, group }, 'madeleine-card-media'),
        el('span', 'madeleine-card-badge', count),
        el('div', 'madeleine-card-name', group.name || '群聊'),
    );
    return card;
}

function wall(cards) {
    const w = el('div', 'madeleine-wall');
    w.append(...cards);
    return w;
}

// ---------- 欢迎页挂载 ----------

function findPanel() {
    return document.querySelector('#chat > .welcomePanel') || document.querySelector('#chat .welcomePanel');
}

/** 「欢迎页按角色找聊天」开着没有（设置栏的 welcomeWall；没存过就是开） */
function wallEnabled() {
    try {
        return ctx().extensionSettings?.madeleine?.welcomeWall !== false;
    } catch {
        return true;
    }
}

function tryMount() {
    if (!wallEnabled()) return;
    const panel = findPanel();
    if (!panel) return;
    if (panel === state.panel && state.root && panel.contains(state.root)) return;
    if (panel.querySelector('.madeleine-root')) return;
    mount(panel);
}

function mount(panel) {
    state.mountToken++;
    state.panel = panel;

    const root = el('div', 'madeleine-root');
    const tabs = el('div', 'madeleine-tabs');
    tabs.setAttribute('role', 'tablist');
    const view = el('div', 'madeleine-view');
    const search = el('label', 'madeleine-search');
    search.append(icon('search'));
    const input = el('input', 'madeleine-search-input');
    input.type = 'search';
    input.placeholder = '搜角色名或存档标题';
    input.value = state.query;
    input.setAttribute('aria-label', '搜角色名或存档标题');
    search.append(input);
    const results = el('div', 'madeleine-results');
    view.append(search, results);
    root.append(tabs, view);

    const recent = panel.querySelector(':scope > .welcomeRecent');
    if (recent) panel.insertBefore(root, recent);
    else panel.append(root);
    state.root = root;

    tabs.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('.madeleine-tab') : null;
        if (!btn) return;
        setTab(btn.dataset.tab);
    });
    input.addEventListener('input', () => {
        clearTimeout(state.searchTimer);
        state.searchTimer = window.setTimeout(() => {
            state.query = input.value.trim();
            renderResults();
        }, 120);
    });
    root.addEventListener('click', onRootClick);
    root.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target instanceof HTMLInputElement) return;
        const target = e.target instanceof Element ? e.target.closest('.madeleine-card, .madeleine-hit') : null;
        if (!target) return;
        e.preventDefault();
        onRootClick({ target });
    });

    renderTabs();
    applyTab();
    applyNativeLook();
    watchNativeLook();
    void runCounts();
}

function unmount() {
    state.mountToken++;
    clearTimeout(state.countTimer);
    clearTimeout(state.searchTimer);
    closeSheet({ silent: true });
    if (state.panel) state.panel.classList.remove('madeleine-hide-recent');
    stopWatchingNativeLook();
    state.root?.remove();
    state.root = null;
    state.panel = null;
}

function startObserver() {
    if (!wallEnabled()) return;
    const chat = document.getElementById('chat');
    if (!chat) return;
    if (!state.observer) {
        state.observer = new MutationObserver(() => {
            if (state.root && !state.root.isConnected) {
                state.mountToken++;
                state.root = null;
                state.panel = null;
            }
            tryMount();
        });
    }
    state.observer.disconnect();
    state.observer.observe(chat, { childList: true });
    tryMount();
}

function stopObserver() {
    state.observer?.disconnect();
}

/** 统一的「撤掉」入口：页签、角色墙、存档面板、观察器、后台统计和缓存全部收走，欢迎页回到酒馆原样 */
function teardownWall() {
    unmount();          // 含关掉存档面板（并退掉它压进浏览器历史的那一层）、摘掉原生面板上的类名、作废进行中的统计
    stopObserver();
    state.observer = null;
    invalidateAll();
    state.lastActive = null;
    state.query = '';
}

/** 设置栏拨动 welcomeWall 时调 */
function onWallToggle(on) {
    if (!on) {
        teardownWall();
        return;
    }
    const id = ctx().getCurrentChatId();
    if (id === undefined || id === null) startObserver();
}

function renderTabs() {
    if (!state.root) return;
    const tabs = state.root.querySelector('.madeleine-tabs');
    const groupCount = getGroups().length;
    const defs = [
        { id: 'chars', label: '按角色' },
        groupCount ? { id: 'groups', label: '群聊', count: groupCount } : null,
        { id: 'recent', label: '最近' },
    ].filter(Boolean);
    if (state.tab === 'groups' && !groupCount) state.tab = 'chars';
    tabs.textContent = '';
    for (const d of defs) {
        const full = d.count ? `${d.label} (${d.count})` : d.label;
        const b = el('button', 'madeleine-tab');
        b.type = 'button';
        b.dataset.tab = d.id;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-label', full);
        // 两份文字，样式决定显示哪一份：整段的给经典样式（和以前的排版完全一样）；
        // 另一份给跟主题走的样子（数字单独一截，好让它小一号；下划线和文字一样宽）。
        // 第二份的字放在属性里、由样式画出来，这样按钮的 textContent 仍然只有一份。
        const split = el('span', 'madeleine-tab-split');
        split.dataset.label = d.count ? `${d.label} ` : d.label;
        split.setAttribute('aria-hidden', 'true');
        if (d.count) {
            const count = el('span', 'madeleine-tab-count');
            count.dataset.count = `(${d.count})`;
            split.append(count);
        }
        b.append(el('span', 'madeleine-tab-plain', full), split);
        tabs.append(b);
    }
}

/**
 * 读酒馆原生按钮和输入框在当前主题下的样子，写成插件根节点（和存档面板）上的几个内部变量，
 * 让「更多」、排序这些按钮和搜索框看起来和主题里的原生控件一样。
 * 主题常常直接改 .menu_button、.text_pole 的选择器而不是改变量，所以只能量出来。
 * 量的办法：在欢迎页里临时放一个看不见的原生按钮和输入框，读完立刻拿掉。
 */
function readNativeLook() {
    const host = state.panel && state.panel.isConnected ? state.panel : document.body;
    const box = el('div');
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden;';
    const btn = el('div', 'menu_button');
    const input = el('input', 'text_pole');
    input.type = 'text';
    input.tabIndex = -1;
    box.append(btn, input);
    host.append(box);
    const look = {};
    try {
        const border = (cs) => (cs.borderTopStyle === 'none' || parseFloat(cs.borderTopWidth) === 0 ? '0 solid transparent' : `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`);
        const b = getComputedStyle(btn);
        look['--madeleine-native-btn-bg'] = b.backgroundColor;
        look['--madeleine-native-btn-text'] = b.color;
        look['--madeleine-native-btn-border'] = border(b);
        look['--madeleine-native-btn-radius'] = b.borderTopLeftRadius;
        const i = getComputedStyle(input);
        look['--madeleine-native-input-bg'] = i.backgroundColor;
        look['--madeleine-native-input-text'] = i.color;
        look['--madeleine-native-input-border'] = border(i);
        look['--madeleine-native-input-radius'] = i.borderTopLeftRadius;
        const ph = getComputedStyle(input, '::placeholder');
        if (ph && ph.color) look['--madeleine-native-input-placeholder'] = ph.color;
    } finally {
        box.remove();
    }
    return look;
}

function applyNativeLook() {
    if (!state.root) return;
    let look;
    try {
        look = readNativeLook();
    } catch (error) {
        console.warn(LOG, 'native look unavailable', error);
        return;
    }
    for (const node of [state.root, document.querySelector('.madeleine-overlay')]) {
        if (!node) continue;
        for (const [name, value] of Object.entries(look)) {
            if (value) node.style.setProperty(name, value);
        }
    }
}

/**
 * 换主题、改主题颜色、改自定义样式之后原生控件的样子会变：等它落定再量一次。
 * 酒馆应用主题时会改 <html> 上的内联变量和自定义样式那个 <style> 的内容，看这两处就够了。
 */
function watchNativeLook() {
    stopWatchingNativeLook();
    let timer = 0;
    const later = () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => { if (state.root) applyNativeLook(); }, 500);
    };
    const observer = new MutationObserver(later);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const custom = document.getElementById('custom-style');
    if (custom) observer.observe(custom, { childList: true, characterData: true, subtree: true });
    state.lookWatch = { observer, stop: () => { clearTimeout(timer); observer.disconnect(); } };
}

function stopWatchingNativeLook() {
    state.lookWatch?.stop();
    state.lookWatch = null;
}

function setTab(tab) {
    if (!TABS.includes(tab)) return;
    state.tab = tab;
    saveTab(tab);
    applyTab();
}

function applyTab() {
    if (!state.root || !state.panel) return;
    const tab = state.tab === 'groups' && !getGroups().length ? 'chars' : state.tab;
    state.root.dataset.tab = tab;
    state.root.querySelectorAll('.madeleine-tab').forEach((b) => {
        const on = b.dataset.tab === tab;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.classList.toggle('is-active', on);
    });
    // 「最近」= 原生列表，只靠根节点上的一个类切显隐，不碰它的 DOM 和事件
    state.panel.classList.toggle('madeleine-hide-recent', tab !== 'recent');
    const view = state.root.querySelector('.madeleine-view');
    view.hidden = tab === 'recent';
    if (tab !== 'recent') renderResults();
}

// ---------- 页面内容 ----------

function sectionTitle(text) {
    return el('div', 'madeleine-section-title', text);
}

function renderResults() {
    if (!state.root) return;
    const results = state.root.querySelector('.madeleine-results');
    if (!results) return;
    const tab = state.root.dataset.tab;
    const q = state.query.toLowerCase();
    results.textContent = '';
    results.dataset.tab = tab;

    if (tab === 'chars') {
        const chars = sortedCharacters();
        if (!q) {
            const chatted = chars.filter(x => hasChatted(x.ch));
            if (!chatted.length) {
                results.append(el('div', 'madeleine-empty', chars.length ? '还没有聊过天的角色。在上面搜角色名，可以找到全部角色卡。' : '还没有角色卡。'));
                return;
            }
            results.append(limitedWall(chatted, 'chars', (x, i) => charCard(x.ch, x.index, i)));
            return;
        }
        const matched = chars.filter(x => String(x.ch.name || '').toLowerCase().includes(q));
        const matchedAvatars = new Set(matched.map(x => x.ch.avatar));
        const hits = findChatHits(q, true);
        const relatedGroups = sortedGroups().filter(g => String(g.name || '').toLowerCase().includes(q)
            || (Array.isArray(g.members) && g.members.some(m => matchedAvatars.has(m))));
        if (hits.length) {
            results.append(sectionTitle('存档标题'), hitList(hits));
        }
        if (matched.length) {
            results.append(sectionTitle('角色'), wall(matched.map((x, i) => charCard(x.ch, x.index, i))));
        }
        if (relatedGroups.length) {
            results.append(sectionTitle('相关群聊'), wall(relatedGroups.map((g, i) => groupCard(g, i))));
        }
        if (!hits.length && !matched.length && !relatedGroups.length) {
            results.append(el('div', 'madeleine-empty', `没有找到「${state.query}」`));
        }
        return;
    }

    if (tab === 'groups') {
        const groups = sortedGroups();
        if (!q) {
            const chatted = groups.filter(groupHasChatted);
            if (!chatted.length) {
                results.append(el('div', 'madeleine-empty', '还没有聊过天的群聊。'));
                return;
            }
            results.append(limitedWall(chatted, 'groups', (g, i) => groupCard(g, i)));
            return;
        }
        const chars = getCharacters();
        const nameOf = (avatar) => chars.find(c => c.avatar === avatar)?.name || '';
        const matched = groups.filter(g => String(g.name || '').toLowerCase().includes(q)
            || (Array.isArray(g.members) && g.members.some(m => nameOf(m).toLowerCase().includes(q))));
        const hits = findChatHits(q, false);
        if (hits.length) results.append(sectionTitle('存档标题'), hitList(hits));
        if (matched.length) results.append(sectionTitle('群聊'), wall(matched.map((g, i) => groupCard(g, i))));
        if (!hits.length && !matched.length) {
            results.append(el('div', 'madeleine-empty', `没有找到「${state.query}」`));
        }
    }
}

/** 只在已经拿到的文件名里搜标题，不为搜索去读聊天内容。 */
function findChatHits(q, includeChars) {
    const hits = [];
    if (includeChars) {
        for (const { ch } of sortedCharacters()) {
            const files = state.simple.get(ch.avatar);
            if (!files) continue;
            for (const f of files) {
                const fileId = stripExt(f);
                const { title, kind } = describeTitle(fileId, ch.name);
                if (title.toLowerCase().includes(q)) {
                    hits.push({ isGroup: false, avatar: ch.avatar, owner: ch.name, fileId, title, kind });
                    if (hits.length >= HIT_LIMIT) return hits;
                }
            }
        }
    }
    for (const g of sortedGroups()) {
        for (const id of Array.isArray(g.chats) ? g.chats : []) {
            const fileId = String(id);
            const { title, kind } = describeTitle(fileId, g.name);
            if (title.toLowerCase().includes(q)) {
                hits.push({ isGroup: true, groupId: String(g.id), group: g, owner: g.name, fileId, title, kind });
                if (hits.length >= HIT_LIMIT) return hits;
            }
        }
    }
    return hits;
}

function hitList(hits) {
    const list = el('div', 'madeleine-hits');
    for (const h of hits) {
        const item = el('div', 'madeleine-hit');
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
        item.dataset.file = h.fileId;
        item.dataset.kind = h.kind;
        item.dataset.isGroup = h.isGroup ? 'true' : 'false';
        if (h.isGroup) item.dataset.groupId = h.groupId;
        else item.dataset.avatar = h.avatar;
        const media = buildMedia(h.isGroup ? { name: h.owner, isGroup: true, group: h.group } : { name: h.owner, avatar: h.avatar }, 'madeleine-hit-media');
        const text = el('div', 'madeleine-hit-text');
        text.append(el('div', 'madeleine-hit-title', h.title), el('div', 'madeleine-hit-owner', h.owner));
        const status = el('span', 'madeleine-hit-status');
        item.append(media, text, status);
        list.append(item);
    }
    return list;
}

function onRootClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const more = target.closest('.madeleine-more');
    if (more instanceof HTMLElement) {
        const kind = more.dataset.kind === 'groups' ? 'groups' : 'chars';
        const wasOpen = state.expanded[kind];
        state.expanded[kind] = !wasOpen;
        renderResults();
        if (wasOpen) state.root?.querySelector('.madeleine-wall')?.scrollIntoView({ block: 'nearest' });
        return;
    }
    const hit = target.closest('.madeleine-hit');
    if (hit instanceof HTMLElement) {
        const isGroup = hit.dataset.isGroup === 'true';
        void openChat(isGroup ? { group: hit.dataset.groupId } : { avatar: hit.dataset.avatar }, hit.dataset.file, hit);
        return;
    }
    const card = target.closest('.madeleine-card');
    if (card instanceof HTMLElement) {
        if (card.dataset.isGroup === 'true') void openSheet({ group: card.dataset.groupId }, card);
        else void openSheet({ avatar: card.dataset.avatar }, card);
    }
}

// ---------- 存档面板 ----------

function resolveEntity(entity) {
    if (entity.group) {
        const group = getGroups().find(g => String(g.id) === String(entity.group));
        return group ? { isGroup: true, group, name: group.name || '群聊', key: String(group.id) } : null;
    }
    const chars = getCharacters();
    const index = chars.findIndex(c => c.avatar === entity.avatar);
    return index === -1 ? null : { isGroup: false, ch: chars[index], index, name: chars[index].name, avatar: entity.avatar, key: entity.avatar };
}

async function openSheet(entity, originCard) {
    const info = resolveEntity(entity);
    if (!info) {
        toastr.warning('找不到这个角色，可能刚被删掉或改了名。');
        return;
    }
    closeSheet({ silent: true });
    const chatEl = document.getElementById('chat');
    const overlay = el('div', 'madeleine-overlay');
    const backdrop = el('div', 'madeleine-backdrop');
    const sheet = el('section', 'madeleine-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', info.name);
    sheet.dataset.isGroup = info.isGroup ? 'true' : 'false';
    if (info.isGroup) sheet.dataset.groupId = info.key;
    else sheet.dataset.avatar = info.key;

    const head = el('header', 'madeleine-sheet-head');
    const headMedia = buildMedia(info.isGroup ? { name: info.name, isGroup: true, group: info.group } : { name: info.name, avatar: info.avatar }, 'madeleine-sheet-media');
    const headText = el('div', 'madeleine-sheet-heading');
    const sub = el('div', 'madeleine-sheet-sub', '读取中…');
    headText.append(el('div', 'madeleine-sheet-name', info.name), sub);
    const newBtn = el('button', 'madeleine-sheet-new');
    newBtn.type = 'button';
    newBtn.append(icon('plus'), el('span', '', '开新聊天'));
    newBtn.hidden = true;
    const closeBtn = el('button', 'madeleine-sheet-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.title = '关闭';
    closeBtn.append(icon('close'));
    head.append(headMedia, headText, newBtn, closeBtn);

    const tools = el('div', 'madeleine-sheet-tools');
    tools.hidden = true;
    const body = el('div', 'madeleine-sheet-body');
    body.append(el('div', 'madeleine-loading', '读取中…'));
    sheet.append(head, tools, body);
    overlay.append(backdrop, sheet);
    document.body.append(overlay);
    applyNativeLook();

    state.sheet = {
        info, overlay, sheet, body, tools, sub, newBtn, list: [],
        originCard, scrollTop: chatEl ? chatEl.scrollTop : 0, token: Symbol('sheet'),
    };
    const token = state.sheet.token;
    try {
        history.pushState({ madeleine: 'sheet' }, '');
        state.sheet.pushed = true;
    } catch { /* 有些嵌入环境不让改历史 */ }

    backdrop.addEventListener('click', () => closeSheet());
    closeBtn.addEventListener('click', () => closeSheet());
    newBtn.addEventListener('click', () => void startNewChat(info));
    body.addEventListener('click', (e) => {
        const item = e.target instanceof Element ? e.target.closest('.madeleine-chat') : null;
        if (item instanceof HTMLElement) void openChat(info.isGroup ? { group: info.key } : { avatar: info.key }, item.dataset.file, item);
        const first = e.target instanceof Element ? e.target.closest('.madeleine-first-chat') : null;
        if (first) void startFirstChat(info);
    });
    body.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = e.target instanceof Element ? e.target.closest('.madeleine-chat') : null;
        if (!(item instanceof HTMLElement)) return;
        e.preventDefault();
        void openChat(info.isGroup ? { group: info.key } : { avatar: info.key }, item.dataset.file, item);
    });
    tools.addEventListener('click', (e) => {
        const b = e.target instanceof Element ? e.target.closest('button[data-action]') : null;
        if (!b) return;
        if (b.dataset.action === 'sort') state.sort = b.dataset.value;
        if (b.dataset.action === 'hide-short') state.hideShort = !state.hideShort;
        renderSheetList();
    });
    requestAnimationFrame(() => overlay.classList.add('is-open'));
    closeBtn.focus({ preventScroll: true });

    try {
        const raw = info.isGroup ? await fetchGroupDetails(info.group) : await fetchDetails(info.avatar);
        if (!state.sheet || state.sheet.token !== token) return;
        state.sheet.list = raw.map(x => toItem(x, info));
        if (!info.isGroup) updateBadge(info.avatar);
        renderSheetList();
    } catch (error) {
        console.error(LOG, error);
        if (!state.sheet || state.sheet.token !== token) return;
        body.textContent = '';
        body.append(el('div', 'madeleine-empty', '存档列表读取失败，详情见控制台。'));
        sub.textContent = '';
    }
}

function toItem(raw, info) {
    const fileId = raw.file_id ? String(raw.file_id) : stripExt(raw.file_name);
    const { title, kind } = describeTitle(fileId, info.name);
    const current = info.isGroup ? String(info.group.chat_id) === fileId : String(info.ch.chat) === fileId;
    const items = Number.isFinite(Number(raw.chat_items)) && !raw.failed ? Number(raw.chat_items) : null;
    return {
        fileId,
        title,
        kind,
        current,
        failed: Boolean(raw.failed),
        preview: raw.failed ? '' : cleanPreview(raw.mes),
        date: toDate(raw.last_mes, fileId),
        items,
        size: raw.file_size || '',
    };
}

function renderSheetList() {
    const s = state.sheet;
    if (!s) return;
    const all = s.list;
    s.sub.textContent = `共 ${all.length} 份存档`;
    s.newBtn.hidden = all.length === 0;

    s.tools.textContent = '';
    const showTools = all.length > TOOLS_THRESHOLD;
    s.tools.hidden = !showTools;
    if (showTools) {
        const seg = el('div', 'madeleine-seg');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', '排序');
        for (const [value, label] of [['time', '时间'], ['items', '楼层']]) {
            const b = el('button', 'madeleine-seg-btn', label);
            b.type = 'button';
            b.dataset.action = 'sort';
            b.dataset.value = value;
            b.setAttribute('aria-pressed', state.sort === value ? 'true' : 'false');
            seg.append(b);
        }
        const toggle = el('button', 'madeleine-toggle', '藏掉只有开场白的存档');
        toggle.type = 'button';
        toggle.dataset.action = 'hide-short';
        toggle.setAttribute('aria-pressed', state.hideShort ? 'true' : 'false');
        s.tools.append(seg, toggle);
    }

    let list = [...all];
    if (showTools && state.hideShort) list = list.filter(x => x.items === null || x.items > 1);
    const byTime = (a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0);
    if (showTools && state.sort === 'items') list.sort((a, b) => ((b.items ?? -1) - (a.items ?? -1)) || byTime(a, b));
    else list.sort(byTime);

    s.body.textContent = '';
    if (!all.length) {
        const empty = el('div', 'madeleine-empty');
        empty.append(el('p', '', s.info.isGroup ? '这个群聊还没有存档。' : '和这个角色还没有聊过。'));
        const b = el('button', 'madeleine-first-chat', '开始第一次聊天');
        b.type = 'button';
        empty.append(b);
        s.body.append(empty);
        return;
    }
    if (!list.length) {
        s.body.append(el('div', 'madeleine-empty', '筛完没有剩下的存档。'));
        return;
    }
    const ul = el('ul', 'madeleine-chat-list');
    for (const item of list) ul.append(chatRow(item));
    s.body.append(ul);
}

function chatRow(item) {
    const li = el('li', 'madeleine-chat');
    li.setAttribute('role', 'button');
    li.tabIndex = 0;
    li.dataset.file = item.fileId;
    li.dataset.kind = item.kind;
    li.dataset.current = item.current ? 'true' : 'false';
    li.dataset.items = item.items === null ? '' : String(item.items);
    li.title = item.fileId;

    const head = el('div', 'madeleine-chat-head');
    head.append(el('span', 'madeleine-chat-title', item.title));
    if (item.current) head.append(el('span', 'madeleine-chat-current', '当前'));
    const preview = el('p', 'madeleine-chat-preview', item.failed ? '（读不到这份存档的详情）' : (item.preview || '（没有可显示的文字）'));
    if (!item.preview) preview.dataset.empty = 'true';
    const meta = el('div', 'madeleine-chat-meta');
    meta.append(el('span', 'madeleine-chat-time', formatWhen(item.date)));
    if (item.items !== null) meta.append(el('span', 'madeleine-chat-items', `${item.items} 楼`));
    meta.append(el('span', 'madeleine-chat-status'));
    li.append(head, preview, meta);
    return li;
}

function closeSheet({ silent = false, fromPop = false } = {}) {
    const s = state.sheet;
    if (!s) return;
    state.sheet = null;
    s.overlay.remove();
    if (!silent) {
        const chatEl = document.getElementById('chat');
        if (chatEl) chatEl.scrollTop = s.scrollTop;
        if (s.originCard?.isConnected) s.originCard.focus({ preventScroll: true });
    }
    if (s.pushed && !fromPop && history.state?.madeleine === 'sheet') {
        history.back();
    }
}

function onPopState() {
    if (state.sheet) closeSheet({ fromPop: true });
}

function onKeyDown(e) {
    if (e.key === 'Escape' && state.sheet) {
        e.stopPropagation();
        closeSheet();
    }
}

// ---------- 打开聊天 / 开新聊天 ----------

function setOpening(itemEl, on) {
    if (!itemEl) return;
    itemEl.classList.toggle('is-opening', on);
    itemEl.setAttribute('aria-disabled', on ? 'true' : 'false');
    const status = itemEl.querySelector('.madeleine-chat-status, .madeleine-hit-status');
    if (status) status.textContent = on ? '正在打开…' : '';
}

async function selectEntity(entity) {
    const c = ctx();
    if (entity.group) {
        if (typeof groupNs?.openGroupById !== 'function') throw new Error('openGroupById unavailable');
        await groupNs.openGroupById(entity.group);
        coreNs?.setActiveGroup?.(entity.group);
    } else {
        const index = getCharacters().findIndex(x => x.avatar === entity.avatar);
        if (index === -1) throw new Error(`character not found: ${entity.avatar}`);
        await c.selectCharacterById(index);
        coreNs?.setActiveCharacter?.(entity.avatar);
    }
    c.saveSettingsDebounced();
}

function isEntitySelected(entity) {
    const c = ctx();
    if (entity.group) return String(c.groupId) === String(entity.group);
    const ch = c.characterId !== undefined ? c.characters?.[c.characterId] : null;
    return !c.groupId && ch?.avatar === entity.avatar;
}

async function openChat(entity, fileId, itemEl) {
    if (!fileId || state.busy) return;
    if (itemEl?.classList.contains('is-opening')) return;
    state.busy = true;
    setOpening(itemEl, true);
    try {
        if (isGenerating()) ctx().stopGeneration();
        // 单角色存档：「直接打开」开着就走直达（只读一遍）；关着、或那边没起来，走下面原来的两步
        const direct = !entity.group && extras?.directOpen?.enabled?.() ? extras.directOpen : null;
        if (direct) {
            const result = await direct.open(entity.avatar, fileId);
            if (result.ok || result.switched) closeSheet({ silent: true });
            if (!result.ok) {
                // 原因已经由直达那边提示过；没找到文件的，让下次打开面板时重新读列表
                if (result.reason === 'missing') invalidateAvatar(entity.avatar);
                setOpening(itemEl, false);
            }
            return;
        }
        await selectEntity(entity);
        // 没切成（酒馆正在保存或生成时官方会放弃切换）就停在这里：再往下会把这份存档名记到别的角色名下
        if (!isEntitySelected(entity)) throw new Error('entity not selected');
        const c = ctx();
        if (c.getCurrentChatId() !== fileId) {
            if (entity.group) await c.openGroupChat(entity.group, fileId);
            else await c.openCharacterChat(fileId);
        }
        if (!isEntitySelected(entity) || ctx().getCurrentChatId() !== fileId) {
            throw new Error(`chat did not open: ${fileId}`);
        }
        closeSheet({ silent: true });
    } catch (error) {
        console.error(LOG, 'open chat failed', error);
        toastr.error('没能打开这份聊天，详情见控制台。');
        setOpening(itemEl, false);
    } finally {
        state.busy = false;
    }
}

async function startFirstChat(info) {
    if (state.busy) return;
    state.busy = true;
    try {
        await selectEntity(info.isGroup ? { group: info.key } : { avatar: info.key });
        closeSheet({ silent: true });
    } catch (error) {
        console.error(LOG, error);
        toastr.error('没能选中这个角色，详情见控制台。');
    } finally {
        state.busy = false;
    }
}

async function startNewChat(info) {
    if (state.busy) return;
    state.busy = true;
    const btn = state.sheet?.newBtn;
    if (btn) btn.disabled = true;
    try {
        if (isGenerating()) ctx().stopGeneration();
        const entity = info.isGroup ? { group: info.key } : { avatar: info.key };
        await selectEntity(entity);
        if (!isEntitySelected(entity)) throw new Error('entity not selected');
        if (typeof coreNs?.doNewChat === 'function') {
            await coreNs.doNewChat({ deleteCurrentChat: false });
        } else {
            toastr.info('已进入这个角色的当前聊天；这一版的酒馆没给插件新建聊天的入口，请从聊天菜单里开新聊天。');
        }
        closeSheet({ silent: true });
    } catch (error) {
        console.error(LOG, error);
        toastr.error('没能开新聊天，详情见控制台。');
        if (btn) btn.disabled = false;
    } finally {
        state.busy = false;
    }
}

// ---------- 事件 ----------

function onChatChanged(chatId) {
    if (!wallEnabled()) return;
    const now = currentEntity();
    invalidateEntity(state.lastActive);
    invalidateEntity(now);
    if (now) state.lastActive = now;
    if (chatId === undefined || chatId === null || chatId === '') {
        startObserver();
    } else {
        unmount();
        stopObserver();
    }
}

function refreshIfMounted({ tabs = false } = {}) {
    if (!state.root) return;
    if (tabs) {
        renderTabs();
        applyTab();
    } else if (state.root.dataset.tab !== 'recent') {
        renderResults();
    }
    void runCounts();
}

function bindEvents() {
    const { eventSource, eventTypes } = ctx();
    // 这些监听只为欢迎页的角色墙服务：开关关着时第一行就返回
    const on = (name, fn) => { if (name) eventSource.on(name, (...args) => { if (!wallEnabled()) return; return fn(...args); }); };
    on(eventTypes.APP_READY, () => {
        const id = ctx().getCurrentChatId();
        if (id === undefined || id === null) startObserver();
    });
    on(eventTypes.CHAT_CHANGED, onChatChanged);
    on(eventTypes.CHAT_CREATED, () => invalidateEntity(currentEntity()));
    on(eventTypes.GROUP_CHAT_CREATED, () => invalidateEntity(currentEntity()));
    on(eventTypes.CHAT_RENAMED, (data) => {
        if (data?.avatarId) invalidateAvatar(data.avatarId);
        else if (data?.groupId) state.groupDetails.delete(String(data.groupId));
        else invalidateAll();
        refreshIfMounted();
    });
    on(eventTypes.CHAT_DELETED, (name) => {
        const file = `${stripExt(name)}.jsonl`;
        let found = false;
        for (const [avatar, files] of state.simple) {
            if (files.includes(file)) { invalidateAvatar(avatar); found = true; }
        }
        if (!found) invalidateAll();
        refreshIfMounted();
    });
    on(eventTypes.GROUP_CHAT_DELETED, () => { state.groupDetails.clear(); refreshIfMounted({ tabs: true }); });
    on(eventTypes.GROUP_UPDATED, () => { state.groupDetails.clear(); refreshIfMounted({ tabs: true }); });
    on(eventTypes.CHARACTER_DELETED, () => { invalidateAll(); refreshIfMounted({ tabs: true }); });
    on(eventTypes.CHARACTER_DUPLICATED, () => refreshIfMounted());
    on(eventTypes.CHARACTER_PAGE_LOADED, () => refreshIfMounted());
    on(eventTypes.CHARACTER_RENAMED, (oldAvatar, newAvatar) => {
        invalidateAvatar(oldAvatar);
        invalidateAvatar(newAvatar);
        refreshIfMounted();
    });
    window.addEventListener('popstate', onPopState);
    document.addEventListener('keydown', onKeyDown, true);
}

async function init() {
    try {
        coreNs = await import(new URL('../../../../script.js', import.meta.url).href);
    } catch (error) {
        console.warn(LOG, 'script.js namespace unavailable', error);
    }
    try {
        groupNs = await import(new URL('../../../group-chats.js', import.meta.url).href);
    } catch (error) {
        console.warn(LOG, 'group-chats.js namespace unavailable', error);
    }
    bindEvents();
    import('./src/settings.js').then((m) => { extras = m.initExtras({ welcomeWall: onWallToggle }) || null; }).catch(error => console.warn(LOG, 'extras unavailable', error)); // 设置栏和各项小功能
    // 扩展可能在 APP_READY 之后才加载完：此刻已经在欢迎页就直接挂
    const id = ctx().getCurrentChatId();
    if (id === undefined || id === null) startObserver();
    console.log(LOG, 'v0.10.0 loaded');
}

void init();
