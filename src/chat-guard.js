// Madeleine · 第三项：防止聊天被开场白覆盖。
// 对 window.fetch 加一层薄包装，只看四条路径（单角色和群聊各一对）：
//   POST /api/chats/get、/api/chats/group/get    聊天的读取：失败就重试两次；仍失败，给这份聊天打上「拦截」标记
//   POST /api/chats/save、/api/chats/group/save  聊天的保存：目标是带标记的聊天时不发出去，直接回一个失败的响应
// 其余请求第一行就原样交给原来的 fetch。标记只在内存里，刷新页面即清空。
// 拦截只在「读取既有聊天失败」时进入：新聊天（含新建的群聊、还没聊过的群）的读取是 200 加空内容，不算失败。
// 群聊的两种失败形态：读取返回非 200，官方当成空聊天、塞进成员的开场白并立刻保存；
// 读取抛异常，官方这次重载直接失败、内存里的聊天已被清空，之后任何一次保存都会把空聊天写盘。两种都靠拦保存挡住。
//
// 以上是酒馆 1.20.0 以前的做法。1.20.0 起官方自己接住了读取失败：弹「Chat could not be loaded」，确定后刷新页面，
// 期间一律不保存。那里我们只留「悄悄重试两次」：不打标记（于是不拦保存、不出提示、不锁输入框、不拦生成），
// 重试仍失败就把失败原样交给官方。

const RETRY_DELAYS = [800, 1500]; // 最多重试 2 次；手机从后台回来时网络要一两秒才醒
const PATH_GET = '/api/chats/get';
const PATH_SAVE = '/api/chats/save';
const PATH_GROUP_GET = '/api/chats/group/get';
const PATH_GROUP_SAVE = '/api/chats/group/save';
const GROUP_PREFIX = '\u0000group\n'; // 群聊的键以它开头；头像文件名里不会有这个字符，和单角色的键不会相撞
const RETRYING = 'retrying';      // 第一次失败起的临时标记：重试期间也拦保存
const BLOCKED = 'blocked';        // 重试用完仍失败

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initChatGuard(api) {
    const { TEXT, LOG, ctx } = api;

    let enabled = api.isOn('chatGuard');
    /** @type {Map<string, string>} 带标记的聊天。单角色的键 = 头像文件名 + 换行 + 聊天文件名；群聊的键 = 前缀 + 群聊聊天文件的标识 */
    const marks = new Map();
    /** 那条常驻提示 */
    let toast = null;
    /** 输入框锁：记着锁之前的 disabled 和占位文字 */
    let lock = null;

    /**
     * 官方自己接得住读取失败吗（酒馆 ≥ 1.20.0）。版本取官方写在页面上的那一行：它在加载扩展之前就填好了。
     * 认不出版本时当作旧版，照旧拦保存。
     */
    let officialGuards = null;
    function officialHandlesFailure() {
        if (officialGuards === null) {
            const m = /SillyTavern (\d+)\.(\d+)\./.exec(document.getElementById('version_display')?.textContent || '');
            if (!m) return false;
            officialGuards = Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 20);
        }
        return officialGuards;
    }

    const originalFetch = window.fetch;
    const pass = (args) => Reflect.apply(originalFetch, window, args);
    const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

    function makeKey(avatar, file) {
        if (typeof avatar !== 'string' || typeof file !== 'string' || !avatar || !file) return null;
        return `${avatar}\n${file}`;
    }

    function makeGroupKey(chatId) {
        if (typeof chatId !== 'string' && typeof chatId !== 'number') return null;
        const id = String(chatId);
        return id ? GROUP_PREFIX + id : null;
    }

    /** @param {boolean} group 这条请求是不是群聊接口（群聊请求体里只有聊天文件的标识 id） */
    function keyFromBody(body, group) {
        if (typeof body !== 'string') return null;
        try {
            const data = JSON.parse(body);
            return group ? makeGroupKey(data?.id) : makeKey(data?.avatar_url, data?.file_name);
        } catch {
            return null;
        }
    }

    /** 当前打开的聊天的键（单角色或群聊）；没开聊天时为 null */
    function currentKey() {
        const c = ctx();
        if (c.groupId) {
            const group = Array.isArray(c.groups) ? c.groups.find(g => g && String(g.id) === String(c.groupId)) : null;
            return group ? makeGroupKey(group.chat_id) : null;
        }
        const ch = c.characterId !== undefined && c.characterId !== null ? c.characters?.[c.characterId] : null;
        return ch ? makeKey(ch.avatar, ch.chat) : null;
    }

    /** 只认「字符串或 URL ＋ init 对象」、同源、POST 的四条路径 */
    function classify(input, init) {
        const raw = typeof input === 'string' ? input : input.href;
        if (raw.indexOf('/api/chats/') === -1) return null;
        if (!init || typeof init !== 'object' || String(init.method || 'GET').toUpperCase() !== 'POST') return null;
        let url;
        try {
            url = new URL(raw, window.location.href);
        } catch {
            return null;
        }
        if (url.origin !== window.location.origin) return null;
        if (url.pathname === PATH_GET) return 'get';
        if (url.pathname === PATH_SAVE) return 'save';
        if (url.pathname === PATH_GROUP_GET) return 'group-get';
        if (url.pathname === PATH_GROUP_SAVE) return 'group-save';
        return null;
    }

    // ---------- 输入框锁 ----------

    function lockInput() {
        if (lock) return;
        const textarea = document.getElementById('send_textarea');
        if (!(textarea instanceof HTMLTextAreaElement)) return;
        lock = {
            textarea,
            disabled: textarea.disabled,
            placeholder: textarea.getAttribute('placeholder'),
            observer: null,
        };
        textarea.disabled = true;
        textarea.setAttribute('placeholder', TEXT.guardPlaceholder);
        document.getElementById('send_form')?.classList.add('madeleine-guard-locked');
        // 官方在连接状态变化时会改占位文字。锁着的时候它一改，就把它的新值记成「原来的」，再换回我们的。
        lock.observer = new MutationObserver(() => {
            if (!lock) return;
            const now = textarea.getAttribute('placeholder');
            if (now !== TEXT.guardPlaceholder) {
                lock.placeholder = now;
                textarea.setAttribute('placeholder', TEXT.guardPlaceholder);
            }
            if (!textarea.disabled) {
                lock.disabled = false;
                textarea.disabled = true;
            }
        });
        lock.observer.observe(textarea, { attributes: true, attributeFilter: ['placeholder', 'disabled'] });
    }

    function unlockInput() {
        if (!lock) return;
        const { textarea, disabled, placeholder, observer } = lock;
        lock = null;
        observer?.disconnect();
        if (textarea.getAttribute('placeholder') === TEXT.guardPlaceholder) {
            if (placeholder === null) textarea.removeAttribute('placeholder');
            else textarea.setAttribute('placeholder', placeholder);
        }
        textarea.disabled = disabled;
        document.getElementById('send_form')?.classList.remove('madeleine-guard-locked');
    }

    // 输入框禁用后发送按钮仍然点得动（会发起一次空输入的生成），锁着的时候在捕获阶段把这一下吃掉
    document.addEventListener('click', (e) => {
        if (!lock) return;
        if (e.target instanceof Element && e.target.closest('#send_but')) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);

    // ---------- 常驻提示 ----------

    function hideToast() {
        const t = toast;
        toast = null;
        if (t?.node.isConnected) {
            try { toastr.clear($(t.node), { force: true }); } catch { t.node.remove(); }
        }
    }

    function textButton(label, role) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'madeleine-guard-btn';
        button.dataset.role = role;
        button.textContent = label;
        return button;
    }

    async function onRetryClick() {
        const t = toast;
        if (!t || t.busy) return;
        t.busy = true;
        t.retry.disabled = true;
        t.reload.disabled = true;
        try {
            await ctx().reloadCurrentChat();
        } catch (error) {
            console.warn(LOG, 'reload failed', error);
        }
        t.busy = false;
        // 读出来了的话，标记已清、这条提示已经收起；还在就说明仍然失败
        if (toast === t && t.node.isConnected) {
            t.retry.disabled = false;
            t.reload.disabled = false;
            t.note.hidden = false;
        }
    }

    function showToast() {
        if (toast?.node.isConnected) return;
        const $toast = toastr.warning(TEXT.guardBody, TEXT.guardTitle, {
            timeOut: 0,
            extendedTimeOut: 0,
            tapToDismiss: false,   // 点一下关不掉
            closeButton: false,
            preventDuplicates: false,
        });
        const node = $toast?.[0];
        if (!node) return;
        node.classList.add('madeleine-guard-toast');
        const note = document.createElement('div');
        note.className = 'madeleine-guard-note';
        note.textContent = TEXT.guardRetryFailed;
        note.hidden = true;
        const actions = document.createElement('div');
        actions.className = 'madeleine-guard-actions';
        const retry = textButton(TEXT.guardRetry, 'primary');
        const reload = textButton(TEXT.guardReload, 'secondary');
        retry.addEventListener('click', (e) => { e.stopPropagation(); void onRetryClick(); });
        reload.addEventListener('click', (e) => { e.stopPropagation(); window.location.reload(); });
        actions.append(retry, reload);
        (node.querySelector('.toast-message') || node).append(note, actions);
        toast = { node, note, retry, reload, busy: false };
    }

    /** 提示和输入框锁只跟着「眼前这份聊天」走：它带着拦截标记就亮，否则收起 */
    function syncUi() {
        try {
            const key = enabled ? currentKey() : null;
            if (key && marks.get(key) === BLOCKED) {
                showToast();
                lockInput();
            } else {
                hideToast();
                unlockInput();
            }
        } catch (error) {
            console.warn(LOG, 'chat guard ui failed', error);
        }
    }

    // ---------- 官方那条「聊天无法保存」 ----------
    // 我们拦下保存后，官方会照常弹一条红色的「聊天无法保存」，和上面那条「原记录安全」读着打架。
    // 拦截之后的一小段时间里把它收掉；只认标题和正文都对得上的那一条，不改 toastr 的任何方法。
    const SRC_SAVE_TITLES = ['Chat could not be saved', 'Group Chat could not be saved', 'Group chat could not be saved'];
    const SRC_SAVE_BODY = 'Check the server connection and reload the page to prevent data loss.';
    let sweepUntil = 0;
    let sweepTimer = 0;

    function translate(text) {
        const fn = ctx().translate;
        return typeof fn === 'function' ? fn(text) : text;
    }

    function sweepSaveError() {
        sweepTimer = 0;
        try {
            const titles = SRC_SAVE_TITLES.map(translate);
            const body = translate(SRC_SAVE_BODY);
            for (const node of document.querySelectorAll('#toast-container > .toast-error')) {
                if (!titles.includes(node.querySelector('.toast-title')?.textContent)) continue;
                if (node.querySelector('.toast-message')?.textContent !== body) continue;
                node.style.display = 'none';
                toastr.clear($(node), { force: true });
            }
        } catch (error) {
            console.warn(LOG, 'save-error sweep failed', error);
            return;
        }
        if (Date.now() < sweepUntil) sweepTimer = window.setTimeout(sweepSaveError, 40);
    }

    function hushSaveError() {
        sweepUntil = Date.now() + 600;
        if (!sweepTimer) sweepTimer = window.setTimeout(sweepSaveError, 0);
    }

    // ---------- 拦截期间不发起生成 ----------
    // 走官方给扩展留的入口（manifest.json 里的 generate_interceptor）：眼前这份聊天带着拦截标记时，
    // 重新生成、继续、斜杠命令触发的生成一律不发出去，免得白花一次生成（结果反正存不了盘）。
    // 群聊的自动轮流发言、点成员让某人发言，最后都落到官方同一个生成函数里，每个成员开口前都会经过这里。
    globalThis.madeleineChatGuardInterceptor = (_chat, _contextSize, abort) => {
        try {
            if (!enabled) return;
            const key = currentKey();
            if (key && marks.get(key) === BLOCKED) {
                console.warn(LOG, 'generation skipped: this chat is paused until it loads again');
                abort(true);
                syncUi();
            }
        } catch (error) {
            console.warn(LOG, 'chat guard interceptor failed', error);
        }
    };

    // ---------- 读取 ----------

    async function guardedGet(args, init, group) {
        const key = keyFromBody(init.body, group);
        if (!key) return pass(args);
        const aborted = () => Boolean(init.signal?.aborted);
        const retryOnly = officialHandlesFailure();
        let failure = null;
        for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
            if (attempt > 0) {
                await sleep(RETRY_DELAYS[attempt - 1]);
                if (aborted()) break;
            }
            try {
                const response = await pass(args);
                if (response.ok) {
                    if (marks.delete(key)) syncUi();
                    return response;
                }
                failure = { response };
            } catch (error) {
                failure = { error };
                if (aborted()) break; // 调用方自己中止的：不重试
            }
            // 从第一次失败起就先打临时标记，重试等待期间进来的保存也拦
            if (enabled && !retryOnly && !marks.has(key)) marks.set(key, RETRYING);
        }
        if (aborted() || !enabled || retryOnly) {
            // 调用方中止的请求不算「读取失败」；中途开关被关掉、或官方自己接得住时，也不留标记
            if (marks.get(key) === RETRYING) marks.delete(key);
        } else {
            marks.set(key, BLOCKED);
            console.warn(LOG, 'chat could not be read; saves to it are paused until it loads again or the page is refreshed');
            syncUi();
        }
        if (failure.error) throw failure.error;
        return failure.response;
    }

    // ---------- 保存 ----------

    function blockedResponse() {
        return new Response(JSON.stringify({ error: 'madeleine_chat_guard', message: TEXT.guardBlockedReason }), {
            status: 503,
            statusText: 'Blocked by Madeleine chat guard',
            headers: { 'Content-Type': 'application/json' },
        });
    }

    /**
     * 这次保存该不该拦。以请求体里写的「哪份聊天」为准（切走聊天后官方的上下文已经指向别处，不能靠它）；
     * 请求体认不出来（比如开了请求压缩，是二进制）时宁可多拦：只要还有聊天带着标记就拦。
     */
    function shouldBlockSave(init, group) {
        if (marks.size === 0) return false;
        const target = keyFromBody(init.body, group);
        return target ? marks.has(target) : true;
    }

    function guardedFetch(input, init) {
        if (!enabled || !(typeof input === 'string' || input instanceof URL)) return pass(arguments);
        let kind = null;
        try {
            kind = classify(input, init);
        } catch {
            kind = null;
        }
        if (kind === 'get' || kind === 'group-get') return guardedGet(arguments, init, kind === 'group-get');
        if (kind === 'save' || kind === 'group-save') {
            let block = false;
            try {
                block = shouldBlockSave(init, kind === 'group-save');
            } catch (error) {
                console.warn(LOG, 'chat guard check failed', error);
            }
            if (block) {
                console.warn(LOG, 'paused a save that would overwrite a chat which failed to load');
                syncUi();
                hushSaveError();
                return Promise.resolve(blockedResponse());
            }
        }
        return pass(arguments);
    }

    window.fetch = guardedFetch;

    const { eventSource, eventTypes } = ctx();
    if (eventTypes.CHAT_CHANGED) eventSource.on(eventTypes.CHAT_CHANGED, () => syncUi());

    return (isOn) => {
        enabled = isOn;
        if (!isOn) marks.clear();
        syncUi();
    };
}
