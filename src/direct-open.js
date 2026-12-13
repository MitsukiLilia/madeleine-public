// Madeleine · 第四项：直接打开点选的聊天存档。
// 官方从欢迎页打开一份「不是上次那份」的聊天要读两遍：先选角色（把上次的聊天整份读出来画一遍），
// 再换到点的那份（清空后又读一遍、画一遍）。这里在选角色之前先把角色对象上的「当前聊天」改成目标，
// 官方第一次读的就是目标；读完补上官方第二步末尾的收尾（把指针写回角色卡）。
// 全程只调用官方导出的函数，不替换、不包裹它们。
//
// 指针的规矩（失败路径逐条见 docs/VERIFICATION-v0.4.md）：
//   - 动指针之前先确认：角色在、目标文件在、酒馆没在保存也没在生成。任何一条不满足都不动指针。
//   - 改了指针但角色没切成：把指针改回去。
//   - 角色切成了：内存里的指针必须和屏幕上的聊天一致，不再改回去（改回去的话，之后的保存会写到另一份聊天名下）。
//   - 切成了但这次读取失败：不把指针写进角色卡；等这份聊天真的读出来了再补写。

const WAIT_IDLE_MS = 3000;   // 等「正在保存／正在生成」停下来，最多等这么久
const OPENING_CLASS = 'madeleine-opening';

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {{ onToggle: (on: boolean) => void, enabled: () => boolean, open: (avatar: string, file: string) => Promise<object> }}
 */
export function initDirectOpen(api) {
    const { TEXT, LOG, ctx } = api;

    /** 酒馆 script.js / group-chats.js 的模块命名空间：只读它们导出的函数和状态 */
    let core = null;
    let groupNs = null;
    import(new URL('../../../../../script.js', import.meta.url).href)
        .then((ns) => { core = ns; })
        .catch((error) => console.warn(LOG, 'direct open: script.js namespace unavailable', error));
    import(new URL('../../../../group-chats.js', import.meta.url).href)
        .then((ns) => { groupNs = ns; })
        .catch((error) => console.warn(LOG, 'direct open: group-chats.js namespace unavailable', error));

    /** 上一次还没开完 */
    let busy = false;
    /** 切过去了但没读出来的那一份：等它读出来再把指针写进角色卡 */
    let pending = null;

    const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

    function ready() {
        return Boolean(core
            && typeof core.unshallowCharacter === 'function'
            && typeof core.createOrEditCharacter === 'function'
            && typeof core.setActiveCharacter === 'function'
            && typeof ctx().selectCharacterById === 'function'
            && typeof ctx().openCharacterChat === 'function');
    }

    function enabled() {
        return api.isOn('directOpen') && ready();
    }

    function findChar(avatar) {
        const list = ctx().characters;
        if (!Array.isArray(list) || !avatar) return null;
        const index = list.findIndex(x => x && x.avatar === avatar);
        return index === -1 ? null : { index, ch: list[index] };
    }

    /** 眼前选中的是不是这个角色（不是群聊） */
    function isSelected(avatar) {
        const c = ctx();
        if (c.groupId) return false;
        const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
        return Boolean(ch && ch.avatar === avatar);
    }

    /** 官方选角色时会直接放弃的几种情况：正在保存、正在生成 */
    function blocked() {
        return Boolean(core?.isChatSaving || core?.is_send_press || groupNs?.is_group_generating);
    }

    async function waitIdle() {
        const end = Date.now() + WAIT_IDLE_MS;
        while (blocked() && Date.now() < end) await sleep(50);
        return !blocked();
    }

    /**
     * 目标聊天文件还在不在。只列文件名，不读聊天内容。
     * @returns {Promise<boolean|null>} 在／不在／没问出来
     */
    async function chatExists(avatar, file) {
        try {
            const response = await fetch('/api/characters/chats', {
                method: 'POST',
                headers: ctx().getRequestHeaders(),
                body: JSON.stringify({ avatar_url: avatar, simple: true }),
            });
            if (!response.ok) return null;
            const data = await response.json();
            if (!Array.isArray(data)) return false; // 这个角色连聊天目录都没有
            return data.some(x => x && (x.file_id === file || x.file_name === `${file}.jsonl`));
        } catch (error) {
            console.warn(LOG, 'direct open: chat list unavailable', error);
            return null;
        }
    }

    function activate(avatar) {
        core.setActiveCharacter(avatar);
        ctx().saveSettingsDebounced();
    }

    /**
     * 官方 openCharacterChat 末尾的收尾：把「当前聊天」写回角色卡。
     * 写之前逐项核对眼前的角色、聊天、表单都还是这一份，有一项对不上就不写。
     */
    async function finish(avatar, file) {
        const c = ctx();
        const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
        if (c.groupId || !ch || ch.avatar !== avatar || ch.chat !== file || c.getCurrentChatId() !== file) return false;
        const form = document.getElementById('form_create');
        const pole = document.getElementById('selected_chat_pole');
        const avatarPole = document.getElementById('avatar_url_pole');
        if (!(form instanceof HTMLFormElement) || form.getAttribute('actiontype') === 'createcharacter') return false;
        if (!(pole instanceof HTMLInputElement) || !(avatarPole instanceof HTMLInputElement) || avatarPole.value !== avatar) return false;
        pole.value = file;
        await core.createOrEditCharacter(new CustomEvent('newChat'));
        return true;
    }

    function fail(reason, text, extra = {}) {
        if (text) toastr.warning(text);
        return { ok: false, reason, ...extra };
    }

    async function run(avatar, file) {
        if (!findChar(avatar)) return fail('no-character', TEXT.directNoCharacter);

        // 幽灵条目：文件已改名或删除。官方这时会照着这个名字新建一份只有开场白的聊天；这里不建，留在原处。
        const exists = await chatExists(avatar, file);
        if (exists === false) return fail('missing', TEXT.directMissing);
        if (exists === null) return fail('unverified', TEXT.directFailed);

        if (!(await waitIdle())) return fail('blocked', TEXT.directBusy);
        let found = findChar(avatar);
        if (!found) return fail('no-character', TEXT.directNoCharacter);

        // 已经是这个角色：不动指针，直接用官方的换聊天
        if (isSelected(avatar)) {
            activate(avatar);
            if (ctx().getCurrentChatId() !== file) await ctx().openCharacterChat(file);
            const ok = isSelected(avatar) && ctx().getCurrentChatId() === file;
            return ok ? { ok: true, route: 'same-character' } : fail('not-opened', TEXT.directFailed, { switched: isSelected(avatar) });
        }

        // 浅加载的角色：官方读聊天前会把它换成完整对象，改在旧对象上的指针会丢。所以先照官方的做法补全，再改。
        await core.unshallowCharacter(String(found.index));
        found = findChar(avatar);
        if (!found) return fail('no-character', TEXT.directNoCharacter);
        if (found.ch.shallow) return fail('shallow', TEXT.directFailed);
        if (blocked()) return fail('blocked', TEXT.directBusy);

        const previous = found.ch.chat;
        const touched = previous !== file;
        let loaded = false;
        const onLoaded = () => { loaded = true; };
        const { eventSource, eventTypes } = ctx();
        if (eventTypes.CHAT_LOADED) {
            eventSource.on(eventTypes.CHAT_LOADED, onLoaded);
            // 排到最前：别的监听再慢，也不耽误我们知道「这次读出来了」
            if (typeof eventSource.makeFirst === 'function') eventSource.makeFirst(eventTypes.CHAT_LOADED, onLoaded);
        }
        let thrown = null;
        try {
            if (touched) found.ch.chat = file;
            await ctx().selectCharacterById(found.index);
            await sleep(0);
        } catch (error) {
            thrown = error;
        } finally {
            if (eventTypes.CHAT_LOADED) eventSource.removeListener(eventTypes.CHAT_LOADED, onLoaded);
        }

        if (!isSelected(avatar)) {
            // 没切成（官方因为正在保存或生成放弃了，或者中途出错）：把改过的指针还原
            const now = findChar(avatar);
            if (touched && now && now.ch.chat === file) now.ch.chat = previous;
            if (thrown) console.warn(LOG, 'direct open: select failed', thrown);
            return fail('not-switched', blocked() ? TEXT.directBusy : TEXT.directFailed);
        }
        if (thrown) console.warn(LOG, 'direct open: select threw after switching', thrown);

        // 从这里起角色已经切过去，内存里的指针跟着屏幕走，不再还原。
        activate(avatar);
        if (ctx().getCurrentChatId() !== file) {
            // 官方第一次读的不是目标（角色对象中途被换成了服务端的版本）：此刻等同官方第一步之后，照官方补第二步
            await ctx().openCharacterChat(file);
            const ok = isSelected(avatar) && ctx().getCurrentChatId() === file;
            return ok ? { ok: true, route: 'two-step' } : fail('not-opened', TEXT.directFailed, { switched: true });
        }
        if (eventTypes.CHAT_LOADED && !loaded) {
            // 切过去了但没读出来（网络问题；开着防覆盖的话那边已经接手）。指针先不写进角色卡，
            // 刷新页面后角色卡指的还是原来那份完好的聊天；等这份真的读出来了再补写。
            pending = { avatar, file };
            return { ok: false, reason: 'read-failed', switched: true };
        }
        const written = await finish(avatar, file);
        if (!written) console.warn(LOG, 'direct open: chat opened, but the card pointer was not written');
        return { ok: true, route: 'direct', written };
    }

    /**
     * 直达打开。上一次还没开完时直接返回 busy，不排队。
     * @returns {Promise<{ ok: boolean, reason?: string, switched?: boolean, route?: string }>}
     */
    async function open(avatar, file) {
        if (busy) return { ok: false, reason: 'busy' };
        busy = true;
        pending = null;
        try {
            return await run(String(avatar), String(file));
        } catch (error) {
            console.warn(LOG, 'direct open failed', error);
            toastr.warning(TEXT.directFailed);
            return { ok: false, reason: 'error', switched: isSelected(String(avatar)) };
        } finally {
            busy = false;
        }
    }

    // ---------- 入口一：欢迎页原生「最近聊天」条目 ----------

    function setOpening(item, on) {
        item.classList.toggle(OPENING_CLASS, on);
        if (on) item.setAttribute('aria-busy', 'true');
        else item.removeAttribute('aria-busy');
        const old = item.querySelector('.madeleine-opening-tag');
        if (old) old.remove();
        if (on) {
            const tag = document.createElement('small');
            tag.className = 'madeleine-opening-tag';
            tag.textContent = TEXT.directOpening;
            (item.querySelector('.chatStats') || item).append(tag);
        }
    }

    document.addEventListener('click', (e) => {
        try {
            const target = e.target instanceof Element ? e.target : null;
            const item = target?.closest('.welcomePanel .recentChat');
            if (!(item instanceof HTMLElement)) return;
            if (!enabled()) return;
            // 条目上的置顶、重命名、删除按钮不接管；群聊条目不接管
            if (target.closest('.chatActions, button, a, input, select, textarea')) return;
            if (item.classList.contains('group') || item.getAttribute('data-group')) return;
            const avatar = item.getAttribute('data-avatar');
            const file = item.getAttribute('data-file');
            if (!avatar || !file) return;
            if (!busy && !findChar(avatar)) return; // 角色找不到：交还官方（它只在控制台报一句）
            // 从这里起由我们打开，官方那次处理不再执行
            e.stopImmediatePropagation();
            e.stopPropagation();
            if (busy || item.classList.contains(OPENING_CLASS)) return; // 上一次还没开完：忽略
            setOpening(item, true);
            void open(avatar, file).then(() => {
                if (item.isConnected) setOpening(item, false);
            });
        } catch (error) {
            console.warn(LOG, 'direct open: click handler failed', error);
        }
    }, true);

    // ---------- 没读出来的那一份，之后读出来了：补写指针 ----------

    const { eventSource, eventTypes } = ctx();
    if (eventTypes.CHAT_LOADED) {
        eventSource.on(eventTypes.CHAT_LOADED, () => {
            const p = pending;
            if (!p || busy) return;
            pending = null;
            if (!api.isOn('directOpen') || !ready()) return;
            finish(p.avatar, p.file).catch(error => console.warn(LOG, 'direct open: late pointer write failed', error));
        });
    }
    if (eventTypes.CHAT_CHANGED) {
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            // 已经换到别处：那一份不再补写
            if (pending && !busy && !(isSelected(pending.avatar) && ctx().getCurrentChatId() === pending.file)) pending = null;
        });
    }

    return {
        onToggle: (isOn) => { if (!isOn) pending = null; },
        enabled,
        open,
    };
}
