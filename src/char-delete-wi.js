// Madeleine · 第十六项：删除角色卡时询问清理世界书。
// 接官方 CHARACTER_DELETED（{ id, character }，服务端删除成功后才发；批量删除时每张卡各发一次）。
// 同一批删除结束时官方 removeCharacterFromUI() 会发一次 CHAT_CHANGED：收到它（或兜底计时到点）就把这一批合并成一个窗口。
//
// 候选书：卡里的主世界书 data.extensions.world，加上 world_info.charLore 里 name === 头像去扩展名 那条的 extraBooks；只列现在确实存在的书。
// 还有谁在用：其他角色的主世界书和 charLore 额外书（排除这一批被删的卡）、全局选择 selected_world_info、
// 人设绑定（power_user.persona_description_lorebook 和 persona_descriptions[*].lorebook）、删除前打开着的那份聊天的 chat_metadata.world_info。
// 官方 deleteCharacter() 一开始就 closeCurrentChat()，把 chat_metadata 换成新的空对象；所以在 CHAT_CHANGED 时记下当时聊天的元数据对象引用，
// 关闭聊天那一刻的那份留作「删除前打开着的聊天」。
//
// 删书用 world-info.js 导出的 deleteWorldInfo(name)（不在 getContext 里，按扩展的实际层级 import）。
// 无论删不删书，都把被删卡在 charLore 里留下的那条记录删掉并 saveSettingsDebounced()。
// 不替换、不包裹任何官方函数。关掉开关：撤掉监听，不再弹窗、不清记录。

const FLUSH_FALLBACK_MS = 4000;
const CLOSED_CHAT_WINDOW_MS = 60000;

const T = {
    title: (names) => `已删除${names.map(n => `「${n}」`).join('')}。它绑定的世界书：`,
    titleMany: (names) => `已删除${names.map(n => `「${n}」`).join('')}。它们绑定的世界书：`,
    main: '主',
    extra: '额外',
    kindOf: (kind, owner) => owner ? `（${kind}，${owner}）` : `（${kind}）`,
    usedByChar: (name) => `角色「${name}」也在用`,
    usedGlobal: '已在全局世界书中开启',
    usedPersona: (name) => `人设「${name}」绑着`,
    usedPersonaCurrent: '当前人设绑着',
    usedChat: (name) => name ? `「${name}」当前的聊天绑着` : '当前聊天绑着',
    hint: '别处还在用的默认不勾。删除后无法恢复。',
    ok: '删除勾选',
    cancel: '都保留',
    doneAll: (n) => `已删除 ${n} 本世界书`,
    doneSome: (n, failed) => `已删除 ${n} 本世界书；没删掉：${failed.map(f => `「${f}」`).join('、')}`,
    noneDone: (failed) => `没能删除：${failed.map(f => `「${f}」`).join('、')}`,
};

/** 给测试看的计数（只增不减） */
export const charDeleteWiStats = { batches: 0, popups: 0, orphansCleaned: 0, deleted: 0, failed: 0 };

const stripExt = (avatar) => String(avatar ?? '').replace(/\.[^/.]+$/, '');

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initCharDeleteWi(api) {
    const { LOG, ctx } = api;
    const stats = charDeleteWiStats;

    let run = null;
    let wiModule = null;

    const guard = (fn) => (...args) => {
        try { return fn(...args); } catch (error) { console.warn(LOG, 'char delete wi failed', error); }
    };

    async function loadWi() {
        if (!wiModule) wiModule = await import(new URL('../../../../world-info.js', import.meta.url).href);
        return wiModule;
    }

    // ---------- 打开着的聊天 ----------

    function snapshotChat() {
        const c = ctx();
        const meta = c.chatMetadata;
        if (c.groupId) {
            const group = (c.groups || []).find(g => String(g.id) === String(c.groupId));
            return { meta, avatar: null, name: group?.name || '' };
        }
        const ch = c.characters?.[c.characterId];
        return { meta, avatar: ch?.avatar || null, name: ch?.name || '' };
    }

    function onChatChanged(r, chatId) {
        if (r.batch) {
            // 一批删除结束：官方 removeCharacterFromUI() 最后发的 CHAT_CHANGED
            clearTimeout(r.batch.timer);
            r.batch.timer = setTimeout(guard(() => flush(r)), 50);
        }
        if (chatId) {
            r.chat = snapshotChat();
            r.closed = null;
        } else {
            r.closed = { snap: r.chat, at: performance.now() };
            r.chat = null;
        }
    }

    function refreshChat(r) {
        try {
            const c = ctx();
            if (c.getCurrentChatId?.()) r.chat = snapshotChat();
        } catch { /* ignore */ }
    }

    // ---------- 收集一批 ----------

    function onDeleted(r, payload) {
        const character = payload?.character;
        if (!character?.avatar) return;
        if (!r.batch) {
            const open = r.chat || (r.closed && performance.now() - r.closed.at < CLOSED_CHAT_WINDOW_MS ? r.closed.snap : null);
            r.batch = { chars: [], chat: open, timer: 0 };
        }
        r.batch.chars.push(character);
        clearTimeout(r.batch.timer);
        r.batch.timer = setTimeout(guard(() => flush(r)), FLUSH_FALLBACK_MS);
    }

    async function flush(r) {
        const batch = r.batch;
        if (!batch || run !== r) return;
        r.batch = null;
        clearTimeout(batch.timer);
        stats.batches++;

        let wi;
        try {
            wi = await loadWi();
        } catch (error) {
            console.warn(LOG, 'char delete wi: world-info module unavailable', error);
            return;
        }
        if (run !== r) return;

        const c = ctx();
        const deletedAvatars = new Set(batch.chars.map(ch => ch.avatar));
        const deletedKeys = new Set(batch.chars.map(ch => stripExt(ch.avatar)));
        const charLore = Array.isArray(wi.world_info?.charLore) ? wi.world_info.charLore : [];
        const existing = new Set(typeof c.getWorldInfoNames === 'function' ? c.getWorldInfoNames() : (wi.world_names || []));

        // 候选书（按书名去重；同一本既是主又是额外时记作主）
        const many = batch.chars.length > 1;
        const items = [];
        const byName = new Map();
        const add = (book, kind, owner) => {
            if (typeof book !== 'string' || !book || !existing.has(book)) return;
            const prev = byName.get(book);
            if (prev) {
                if (kind === T.main && prev.kind !== T.main) prev.kind = T.main;
                if (many && owner && !prev.owners.includes(owner)) prev.owners.push(owner);
                return;
            }
            const item = { book, kind, owners: many && owner ? [owner] : [], reasons: [] };
            byName.set(book, item);
            items.push(item);
        };
        for (const ch of batch.chars) {
            add(ch?.data?.extensions?.world, T.main, ch.name);
            const lore = charLore.find(e => e?.name === stripExt(ch.avatar));
            for (const b of lore?.extraBooks || []) add(b, T.extra, ch.name);
        }

        // 被删卡留下的 charLore 记录：无论删不删书都清掉
        let cleaned = 0;
        for (let i = charLore.length - 1; i >= 0; i--) {
            if (deletedKeys.has(charLore[i]?.name)) { charLore.splice(i, 1); cleaned++; }
        }
        if (cleaned) {
            stats.orphansCleaned += cleaned;
            try { c.saveSettingsDebounced(); } catch (error) { console.warn(LOG, 'char delete wi: save failed', error); }
        }

        if (!items.length) return;

        // 还有谁在用
        const others = (c.characters || []).filter(ch => ch && !deletedAvatars.has(ch.avatar));
        const nameByKey = new Map(others.map(ch => [stripExt(ch.avatar), ch.name]));
        const selected = Array.isArray(wi.selected_world_info) ? wi.selected_world_info : [];
        const pu = c.powerUserSettings || {};
        const personaNames = pu.personas || {};
        const descriptors = pu.persona_descriptions || {};
        const chat = batch.chat;
        const chatOwnedByDeleted = !!(chat?.avatar && deletedAvatars.has(chat.avatar));
        const chatBook = chat && !chatOwnedByDeleted ? chat.meta?.world_info : null;

        for (const item of items) {
            const reasons = new Set();
            for (const ch of others) {
                if (ch?.data?.extensions?.world === item.book) reasons.add(T.usedByChar(ch.name));
            }
            for (const e of charLore) {
                if (e?.extraBooks?.includes(item.book)) reasons.add(T.usedByChar(nameByKey.get(e.name) ?? e.name));
            }
            if (selected.includes(item.book)) reasons.add(T.usedGlobal);
            const personaHits = new Set();
            for (const [avatar, d] of Object.entries(descriptors)) {
                if (d?.lorebook === item.book) personaHits.add(avatar);
            }
            for (const avatar of personaHits) reasons.add(T.usedPersona(personaNames[avatar] || avatar));
            if (!personaHits.size && pu.persona_description_lorebook === item.book) reasons.add(T.usedPersonaCurrent);
            if (chatBook && chatBook === item.book) reasons.add(T.usedChat(chat.name));
            item.reasons = [...reasons];
        }

        const names = batch.chars.map(ch => ch.name);
        const picked = await ask(r, items, names);
        if (!picked || run !== r) return;

        const done = [];
        const failed = [];
        for (const book of picked) {
            let ok = false;
            try {
                ok = (await wi.deleteWorldInfo(book)) === true;
            } catch (error) {
                console.warn(LOG, `char delete wi: delete ${book} failed`, error);
                ok = false;
            }
            (ok ? done : failed).push(book);
        }
        stats.deleted += done.length;
        stats.failed += failed.length;
        try {
            if (!failed.length) toastr.success(T.doneAll(done.length));
            else if (done.length) toastr.warning(T.doneSome(done.length, failed));
            else toastr.error(T.noneDone(failed));
        } catch { /* toastr unavailable */ }
    }

    // ---------- 窗口 ----------

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    async function ask(r, items, names) {
        const c = ctx();
        const { Popup, POPUP_TYPE, POPUP_RESULT } = c;
        if (typeof Popup !== 'function') return null;

        const root = el('div', 'madeleine-cdw');
        root.append(el('div', 'madeleine-cdw-title', names.length > 1 ? T.titleMany(names) : T.title(names)));
        const list = el('div', 'madeleine-cdw-list');
        const boxes = [];
        items.forEach((item, i) => {
            const row = el('label', 'madeleine-cdw-row checkbox_label');
            const id = `madeleine_cdw_${Date.now()}_${i}`;
            row.htmlFor = id;
            row.dataset.book = item.book;
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.id = id;
            box.checked = item.reasons.length === 0;
            const textWrap = el('span', 'madeleine-cdw-text');
            const name = el('span', 'madeleine-cdw-name', item.book);
            name.title = item.book;
            const kind = el('span', 'madeleine-cdw-kind', T.kindOf(item.kind, item.owners.join('、')));
            const line = el('span', 'madeleine-cdw-line');
            line.append(name, kind);
            textWrap.append(line);
            if (item.reasons.length) textWrap.append(el('span', 'madeleine-cdw-reason', item.reasons.join('；')));
            row.append(box, textWrap);
            list.append(row);
            boxes.push([box, item.book]);
        });
        root.append(list, el('div', 'madeleine-cdw-hint', T.hint));

        const count = () => boxes.filter(([b]) => b.checked).length;
        const popup = new Popup(root, POPUP_TYPE.CONFIRM, '', {
            okButton: T.ok,
            cancelButton: T.cancel,
            allowVerticalScrolling: true,
            leftAlign: true,
            onClosing: (p) => !(p.result === POPUP_RESULT.AFFIRMATIVE && count() === 0),
        });
        const syncOk = () => {
            const empty = count() === 0;
            popup.okButton?.classList.toggle('disabled', empty);
            popup.okButton?.setAttribute('aria-disabled', String(empty));
        };
        for (const [b] of boxes) b.addEventListener('change', syncOk);
        syncOk();
        r.popup = popup;
        stats.popups++;
        let result;
        try {
            result = await popup.show();
        } finally {
            if (r.popup === popup) r.popup = null;
        }
        if (result !== POPUP_RESULT.AFFIRMATIVE) return null;
        return boxes.filter(([b]) => b.checked).map(([, book]) => book);
    }

    // ---------- 开关 ----------

    function start() {
        if (run) return;
        const r = { handlers: [], batch: null, chat: null, closed: null, popup: null };
        run = r;
        const { eventSource, eventTypes } = ctx();
        const on = (name, fn) => {
            const type = eventTypes?.[name];
            if (!eventSource || !type) return;
            const h = guard(fn);
            eventSource.on(type, h);
            r.handlers.push([type, h]);
        };
        on('CHARACTER_DELETED', (payload) => onDeleted(r, payload));
        on('CHAT_CHANGED', (chatId) => onChatChanged(r, chatId));
        on('MESSAGE_SENT', () => refreshChat(r));
        on('MESSAGE_RECEIVED', () => refreshChat(r));
        refreshChat(r);
        loadWi().catch(error => console.warn(LOG, 'char delete wi: world-info module unavailable', error));
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        if (r.batch) clearTimeout(r.batch.timer);
        r.batch = null;
        try {
            const { eventSource } = ctx();
            for (const [type, h] of r.handlers) eventSource?.removeListener(type, h);
        } catch (error) {
            console.warn(LOG, 'char delete wi: events unavailable', error);
        }
        r.handlers = [];
    }

    const toggleFeature = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'char delete wi: toggle switch failed', error);
        }
    };
    if (api.isOn('charDeleteWi')) toggleFeature(true);
    return toggleFeature;
}
