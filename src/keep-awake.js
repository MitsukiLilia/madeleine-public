// Madeleine · 第十五项：生成回复时保持亮屏。
// 生成期间向浏览器申请 Screen Wake Lock，结束或停止时释放。
//
// 「正在生成」的判断：
//   - GENERATION_STARTED（跳过 dryRun；quiet 也算）开始；
//   - body[data-generating] 是官方 deactivateSendButtons / activateSendButtons 维护的标记，MutationObserver 观察它；
//   - 群聊：GROUP_WRAPPER_STARTED 到 GROUP_WRAPPER_FINISHED 之间成员之间标记会短暂消失，整段都算在生成；
//   - GENERATION_ENDED / 标记消失后稍等一下再核对，标记仍不在、群聊也没在进行才算结束；
//   - GENERATION_STOPPED（用户点停止）立即释放。
//   - STARTED 之后被斜杠命令拦下等情况标记从未出现：过了宽限时间仍没有标记就释放（标记出现过以后不再用宽限）。
// 页面切到后台时浏览器会自己收回锁；回到前台仍在生成时重新申请。
// 不支持（没有 navigator.wakeLock、非安全上下文、申请被拒）时只 console.debug 一次。
//
// 中断提示条：
//   官方流式出错只走 StreamingProcessor.onErrorStreaming()，它是唯一把 isStopped 设为 true 的地方，并且不把 isFinished 设为 true；
//   用户点停止走 onStopStreaming()，先把 isFinished 设为 true，之后的读流异常不会再进 onErrorStreaming。
//   出错路径不会把模块变量 streamingProcessor 置空，所以在 GENERATION_ENDED（由 onErrorStreaming → unblockGeneration → hideStopButton 发出）
//   和标记消失时，getContext().streamingProcessor 仍是这一次的处理器，可以读到 isStopped === true && isFinished === false。
//   只有同时满足：本次生成期间页面进过后台、出错发生在后台或回到前台后不久、处理器是本次生成里新建的、类型不是 impersonate/quiet、
//   期间没有收到 GENERATION_STOPPED，才在回到前台后显示提示条。
// 不替换、不包裹任何官方函数。［继续］和官方自动继续一样触发 #option_continue 的 click。

const BAR_CLASS = 'madeleine-ka-bar';
const GRACE_MS = 1500;
const SETTLE_MS = 300;
const RESUME_WINDOW_MS = 10000;

const T = {
    text: '刚才切到后台，回复可能没写完',
    cont: '继续',
    close: '关闭提示',
};

/** 给测试看的计数（只增不减） */
export const keepAwakeStats = { requests: 0, releases: 0, bars: 0, continues: 0 };

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initKeepAwake(api) {
    const { LOG, ctx } = api;
    const stats = keepAwakeStats;

    /** 运行中的一套东西；关着时是 null */
    let run = null;
    let unsupportedLogged = false;

    const guard = (fn) => (...args) => {
        try { return fn(...args); } catch (error) { console.warn(LOG, 'keep awake failed', error); }
    };

    const debugOnce = (reason, error) => {
        if (unsupportedLogged) return;
        unsupportedLogged = true;
        console.debug(LOG, `keep awake skipped: ${reason}`, error ?? '');
    };

    const bodyGenerating = () => document.body?.dataset?.generating === 'true';

    // ---------- 亮屏锁 ----------

    function supported() {
        if (!window.isSecureContext) { debugOnce('insecure context'); return false; }
        const wl = navigator.wakeLock;
        if (!wl || typeof wl.request !== 'function') { debugOnce('wake lock api unavailable'); return false; }
        return true;
    }

    function acquire(r) {
        if (r.sentinel && r.sentinel.released === true) r.sentinel = null;
        if (r.sentinel || r.requesting || r.denied) return;
        if (document.visibilityState !== 'visible') return;
        if (!supported()) return;
        r.requesting = true;
        let pending;
        try {
            pending = navigator.wakeLock.request('screen');
        } catch (error) {
            r.requesting = false;
            r.denied = true;
            debugOnce('request threw', error);
            return;
        }
        stats.requests++;
        Promise.resolve(pending).then((sentinel) => {
            r.requesting = false;
            if (!sentinel) return;
            if (run !== r || !r.want) {
                releaseSentinel(sentinel);
                return;
            }
            r.sentinel = sentinel;
            try {
                sentinel.addEventListener?.('release', () => {
                    if (r.sentinel === sentinel) r.sentinel = null;
                }, { once: true });
            } catch { /* sentinel without events */ }
        }, (error) => {
            r.requesting = false;
            r.denied = true;
            debugOnce('request rejected', error);
        });
    }

    function releaseSentinel(sentinel) {
        if (!sentinel || sentinel.released === true) return;
        stats.releases++;
        try {
            Promise.resolve(sentinel.release()).catch(() => {});
        } catch { /* already released */ }
    }

    function release(r) {
        const s = r.sentinel;
        r.sentinel = null;
        releaseSentinel(s);
    }

    function sync(r) {
        if (r.want) acquire(r); else release(r);
    }

    // ---------- 生成状态 ----------

    function generatingNow(r) {
        if (r.stoppedByUser) return false;
        if (bodyGenerating()) { r.sawBody = true; return true; }
        if (r.groupActive) return true;
        // 宽限只用在「开始了、但官方还没把标记挂上」这一段；标记出现过又消失就是结束
        return !r.sawBody && r.startedAt > 0 && performance.now() - r.startedAt < GRACE_MS;
    }

    function schedule(r, ms) {
        clearTimeout(r.checkTimer);
        r.checkTimer = setTimeout(guard(() => check(r)), ms);
    }

    function check(r) {
        if (run !== r) return;
        inspect(r);
        if (generatingNow(r)) {
            r.want = true;
            sync(r);
            if (!bodyGenerating() && !r.groupActive) schedule(r, GRACE_MS);
            return;
        }
        r.want = false;
        r.startedAt = 0;
        release(r);
        finishSession(r);
    }

    /** 读官方流式处理器的状态，记下本次是不是走了出错路径 */
    function inspect(r) {
        const s = r.session;
        if (!s || s.errored) return;
        let sp = null;
        try { sp = ctx().streamingProcessor; } catch { sp = null; }
        if (!sp || sp === s.spBefore) return;
        if (sp.isStopped !== true || sp.isFinished === true) return;
        if (sp.type === 'impersonate' || sp.type === 'quiet') return;
        const now = performance.now();
        const nearResume = r.visibleAt > 0 && now - r.visibleAt < RESUME_WINDOW_MS;
        if (document.visibilityState === 'hidden' || (s.hidden && nearResume)) s.errored = true;
    }

    function finishSession(r) {
        const s = r.session;
        r.session = null;
        if (!s) return;
        if (s.errored && s.hidden && !s.stopped) {
            r.pendingBar = true;
            if (document.visibilityState === 'visible') showBar(r);
        }
    }

    // ---------- 提示条 ----------

    function showBar(r) {
        r.pendingBar = false;
        hideBar(r);
        const form = document.getElementById('send_form');
        const host = form?.parentElement;
        if (!host) return;
        const bar = document.createElement('div');
        bar.className = BAR_CLASS;
        bar.setAttribute('role', 'status');
        const text = document.createElement('span');
        text.className = 'madeleine-ka-text';
        text.textContent = T.text;
        const cont = document.createElement('div');
        cont.className = 'menu_button madeleine-ka-continue';
        cont.setAttribute('role', 'button');
        cont.tabIndex = 0;
        cont.textContent = T.cont;
        const x = document.createElement('div');
        x.className = 'madeleine-ka-close';
        x.setAttribute('role', 'button');
        x.setAttribute('aria-label', T.close);
        x.title = T.close;
        x.tabIndex = 0;
        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-xmark';
        x.append(icon);
        bar.append(text, cont, x);

        const onContinue = guard((e) => {
            e?.preventDefault?.();
            hideBar(r);
            stats.continues++;
            const $ = window.jQuery;
            if (typeof $ === 'function') $('#option_continue').trigger('click');
            else document.getElementById('option_continue')?.click();
        });
        const onClose = guard((e) => {
            e?.preventDefault?.();
            hideBar(r);
        });
        const keys = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') fn(e); };
        cont.addEventListener('click', onContinue);
        cont.addEventListener('keydown', keys(onContinue));
        x.addEventListener('click', onClose);
        x.addEventListener('keydown', keys(onClose));

        host.insertBefore(bar, form);
        r.bar = bar;
        stats.bars++;
    }

    function hideBar(r) {
        r.pendingBar = false;
        r.bar?.remove();
        r.bar = null;
    }

    // ---------- 事件 ----------

    function onStarted(r, type, _options, dryRun) {
        if (dryRun === true) return;
        r.stoppedByUser = false;
        r.denied = false;
        r.sawBody = bodyGenerating();
        r.startedAt = performance.now();
        r.want = true;
        sync(r);
        if (type !== 'quiet') {
            hideBar(r);
            if (!r.session) {
                let spBefore = null;
                try { spBefore = ctx().streamingProcessor; } catch { spBefore = null; }
                r.session = { hidden: document.visibilityState === 'hidden', stopped: false, errored: false, spBefore };
            }
        }
        schedule(r, GRACE_MS);
    }

    function onEnded(r) {
        inspect(r);
        schedule(r, SETTLE_MS);
    }

    function onStopped(r) {
        if (r.session) r.session.stopped = true;
        r.stoppedByUser = true;
        r.want = false;
        release(r);
        schedule(r, SETTLE_MS);
    }

    function onBodyMutation(r) {
        if (bodyGenerating()) {
            r.sawBody = true;
            if (r.stoppedByUser) return;
            r.want = true;
            sync(r);
        } else {
            inspect(r);
            schedule(r, SETTLE_MS);
        }
    }

    function onVisibility(r) {
        if (document.visibilityState === 'hidden') {
            if (r.session) r.session.hidden = true;
            return;
        }
        r.visibleAt = performance.now();
        if (r.want && generatingNow(r)) {
            r.denied = false;
            acquire(r);
        }
        inspect(r);
        if (r.pendingBar) showBar(r);
    }

    function start() {
        if (run) return;
        const r = {
            want: false, sentinel: null, requesting: false, denied: false,
            startedAt: 0, sawBody: false, visibleAt: 0, groupActive: false, stoppedByUser: false,
            session: null, pendingBar: false, bar: null, checkTimer: 0,
            handlers: [], mo: null, onVis: null,
        };
        run = r;
        const { eventSource, eventTypes } = ctx();
        const on = (name, fn) => {
            const type = eventTypes?.[name];
            if (!eventSource || !type) return;
            const h = guard(fn);
            eventSource.on(type, h);
            r.handlers.push([type, h]);
        };
        on('GENERATION_STARTED', (type, options, dryRun) => onStarted(r, type, options, dryRun));
        on('GENERATION_ENDED', () => onEnded(r));
        on('GENERATION_STOPPED', () => onStopped(r));
        on('GROUP_WRAPPER_STARTED', () => { r.groupActive = true; });
        on('GROUP_WRAPPER_FINISHED', () => { r.groupActive = false; inspect(r); schedule(r, SETTLE_MS); });
        on('MESSAGE_SENT', () => hideBar(r));
        on('CHAT_CHANGED', () => { hideBar(r); r.session = null; });

        r.mo = new MutationObserver(guard(() => onBodyMutation(r)));
        r.mo.observe(document.body, { attributes: true, attributeFilter: ['data-generating'] });
        r.onVis = guard(() => onVisibility(r));
        document.addEventListener('visibilitychange', r.onVis);

        if (bodyGenerating()) {
            r.want = true;
            sync(r);
        }
    }

    function stop() {
        const r = run;
        if (!r) return;
        run = null;
        clearTimeout(r.checkTimer);
        r.want = false;
        release(r);
        hideBar(r);
        r.session = null;
        r.mo?.disconnect();
        document.removeEventListener('visibilitychange', r.onVis);
        try {
            const { eventSource } = ctx();
            for (const [type, h] of r.handlers) eventSource?.removeListener(type, h);
        } catch (error) {
            console.warn(LOG, 'keep awake: events unavailable', error);
        }
        r.handlers = [];
    }

    const toggleFeature = (on) => {
        try {
            if (on) start(); else stop();
        } catch (error) {
            console.warn(LOG, 'keep awake: toggle switch failed', error);
        }
    };
    if (api.isOn('keepAwake')) toggleFeature(true);
    return toggleFeature;
}
