// Madeleine · 第二项：预设没变就不提示重载。
// 主 API 类型和预设名都没变、却收到「主 API 变了」的事件时，把正则扩展弹的那条重载提示收掉。
// 不改 toastr 的任何方法：只在事件后的一小段时间里到提示容器里找那一条，交给 toastr.clear 收走。

const WATCH_MS = 500;      // 事件之后留意多久
const POLL_MS = 40;
const KEEP_MS = 3000;      // 预设或主 API 真的换了之后，这段时间内一条都不收

// 正则扩展弹提示用的英文原文（翻译表的键）。译文在运行时向酒馆的翻译函数要，不写死。
const SRC_LINE_1 = 'Reload the chat for regex to take effect';
const SRC_LINE_2 = 'Click here to reload immediately';
const SRC_TITLE = 'Preset \'${0}\' contains enabled regex scripts';

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initReloadToast(api) {
    const { LOG, ctx } = api;

    let lastApi = null;
    let lastPreset = null;
    let keepUntil = 0;
    let watchUntil = 0;
    let timer = 0;
    /** 预设真的换了时出现的提示：记下来，以后也不收 */
    const keep = new WeakSet();

    function current() {
        const c = ctx();
        let preset = null;
        try {
            preset = c.getPresetManager?.()?.getSelectedPresetName?.() ?? null;
        } catch { /* 这种主 API 没有预设管理器 */ }
        return { api: c.mainApi ?? null, preset };
    }

    function translate(text) {
        const fn = ctx().translate;
        return typeof fn === 'function' ? fn(text) : text;
    }

    function isReloadToast(node) {
        if (!(node instanceof HTMLElement) || !node.classList.contains('toast-info')) return false;
        const message = node.querySelector('.toast-message');
        const title = node.querySelector('.toast-title');
        if (!message || !title || !message.querySelector('u')) return false;
        if (message.textContent !== translate(SRC_LINE_1) + translate(SRC_LINE_2)) return false;
        const [head, tail = ''] = translate(SRC_TITLE).split('${0}');
        const text = title.textContent || '';
        return text.length >= head.length + tail.length && text.startsWith(head) && text.endsWith(tail);
    }

    function reloadToasts() {
        const box = document.getElementById('toast-container');
        return box ? Array.from(box.children).filter(isReloadToast) : [];
    }

    function sweep() {
        for (const node of reloadToasts()) {
            if (keep.has(node)) continue;
            node.style.display = 'none'; // 先藏起来，免得淡出动画闪一下
            toastr.clear($(node), { force: true });
        }
    }

    function tick() {
        timer = 0;
        try {
            if (api.isOn('quietReloadToast') && Date.now() >= keepUntil) sweep();
        } catch (error) {
            console.warn(LOG, 'reload toast sweep failed', error);
            return;
        }
        if (Date.now() < watchUntil) timer = window.setTimeout(tick, POLL_MS);
    }

    function stopWatching() {
        watchUntil = 0;
        if (timer) window.clearTimeout(timer);
        timer = 0;
    }

    /**
     * 记住新的状态。真的变了就返回 true，并开一段「不收」的时间。
     * 主 API 只看顶层大类（getContext().mainApi）；聊天补全内部换来源不算变化。
     * @param {boolean} [force] 预设事件：哪怕名字没变（重选同一个、导入覆盖同名）也当作变了，那条提示要留
     */
    function remember(force = false) {
        const now = current();
        const changed = force || now.api !== lastApi || now.preset !== lastPreset;
        lastApi = now.api;
        lastPreset = now.preset;
        if (changed) {
            stopWatching();
            keepUntil = Date.now() + KEEP_MS;
            // 这段时间里出现的重载提示都是该留的；到点把它们记下，之后也不碰
            window.setTimeout(() => {
                try { reloadToasts().forEach(n => keep.add(n)); } catch { /* 容器不在了 */ }
            }, KEEP_MS);
        }
        return changed;
    }

    const { eventSource, eventTypes } = ctx();
    const on = (name, fn) => { if (name) eventSource.on(name, fn); };

    on(eventTypes.APP_READY, () => {
        try {
            const now = current();
            lastApi = now.api;
            lastPreset = now.preset;
        } catch (error) {
            console.warn(LOG, 'reload toast init failed', error);
        }
    });
    on(eventTypes.PRESET_CHANGED, () => {
        try { remember(true); } catch (error) { console.warn(LOG, error); }
    });
    on(eventTypes.MAIN_API_CHANGED, () => {
        try {
            if (lastApi === null && lastPreset === null) { remember(); return; }
            if (remember()) return;                    // 真的换了：不干预
            if (!api.isOn('quietReloadToast')) return;
            if (Date.now() < keepUntil) return;        // 刚换过预设，分不清是哪条：都留着
            watchUntil = Date.now() + WATCH_MS;
            if (!timer) tick();
        } catch (error) {
            console.warn(LOG, 'reload toast handler failed', error);
        }
    });

    return (isOn) => {
        if (!isOn) stopWatching();
    };
}
