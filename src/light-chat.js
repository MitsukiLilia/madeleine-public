// Madeleine · 第九项：长聊天与切换美化提速。
// 离屏幕远的楼层进入「休息」：一个类名加一条样式规则（content-visibility: auto 加按楼实测的占位高度），
// 浏览器就不再为它们的内部做样式计算和排版；滑到附近之前提前「醒来」。
// 楼层节点、文字、酒馆内存里的聊天都原样留着，只是画面这一层暂缓。
//
// 画面稳定靠三件事：
//   1. 占位高度是这一楼进入休息前一刻量的，每次进入休息都重新量。
//   2. 楼层醒来的那一下，先记下屏幕最上面那一楼的位置，醒来后再量一次，差多少就把聊天区滚动位置补多少
//      （原本贴着底就继续贴着底）。这一步和醒来发生在同一帧里，画出来之前就补完了。
//   3. 切换美化、改字号、聊天区变宽变窄之后，休息中楼层的占位高度会过期。这时什么都不主动做：
//      楼层进入缓冲区醒来时照常量真实高度、照常补位，下次休息时写入新的高度。
//      代价是没滑到过的区域总高度不准（滚动条长度会随着滑动慢慢修正）。
//
// 还替官方收一下楼层的「…」菜单：官方点别处收起时要对全部楼层问一遍「藏着没有」，而每问一楼休息中的楼，
// 浏览器就得当场把那一楼补算一次，楼多时整页冻住好几秒。所以运行期间抢先把开着的菜单收掉，
// 动画和收完的样子照官方，只碰菜单所在的那一楼；官方随后查不到开着的菜单，自己就返回了。
//
// 电脑上的 Ctrl+Enter 是同一类毛病：官方先对全部楼层问两遍「看得见吗」（找有没有正在编辑的楼），
// 1500 楼要冻十几秒。这里在按下 Ctrl+Enter 的那一下里，让休息中的楼直接回答「看不见」、不去量：
// 休息中的楼离屏幕很远、里面也没有打开的编辑框（正在编辑的楼永不休息），答案本来就是这个。
// 做法是给 jQuery 的 :visible 判断包一层，只在那一下按键的处理过程中生效，其余时候原样转交。
//
// 除了上面 :visible 那一层，不替换、不包裹任何官方函数；只观察 #chat 的直接子节点增删，不观察子树。
// 关掉开关时：断开所有观察器和监听（包括上面收菜单和按键的两段），摘掉全部类名和自定义属性。

const REST_CLASS = 'madeleine-rest';
const HEIGHT_VAR = '--madeleine-rest-h';
const KEEP_TAIL = 3;            // 最后这么多楼永不休息（含正在流式生成的那一楼）
const REST_BUDGET_MS = 4;       // 一批「进入休息」里量高度最多花这么久
const REST_BATCH_MAX = 40;
const REST_BACKLOG = 120;       // 一次积压超过这么多楼（跳转把整份聊天都加载进来），改成「先分段量完，最后一次写入」
const REST_SLICE_MS = 12;       // 那时每一段量多久；只量不写不会引出重绘，手指点下去随时插得进来
const REST_STILL_MS = 100;      // 隔这么久滚动位置没变，才算停下、可以写
const SHIFT_MIN = 0.5;          // 位置差不到半像素不补

/** 给测试看的计数（只增不减，关掉开关不清零） */
export const lightChatStats = { io: 0, rests: 0, wakes: 0, shifts: 0, mutations: 0, fixedChecks: 0, fixedMs: 0 };

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initLightChat(api) {
    const { LOG, ctx } = api;
    const stats = lightChatStats;

    /** 官方 script.js 的导出：收菜单的动画时长和缓动要和它一致（开了「减少动态效果」时它会变成 0） */
    let core = null;
    import(new URL('../../../../../script.js', import.meta.url).href)
        .then((ns) => { core = ns; })
        .catch(error => console.warn(LOG, 'light chat: script.js unavailable', error));

    /** 运行中的一套东西；关着时是 null */
    let run = null;

    const supported = () => typeof IntersectionObserver === 'function'
        && typeof MutationObserver === 'function'
        && typeof CSS !== 'undefined' && CSS.supports?.('content-visibility', 'auto') === true
        && CSS.supports?.('contain-intrinsic-height', '1px') === true;

    const now = () => performance.now();

    function guard(name, fn) {
        return (...args) => {
            try {
                return fn(...args);
            } catch (error) {
                console.warn(LOG, `light chat: ${name} failed`, error);
            }
        };
    }

    // ---------- 楼层的状态 ----------

    const isFloor = (node) => node instanceof HTMLElement && node.classList.contains('mes');

    function register(el) {
        const r = run;
        if (!r || r.floors.has(el)) return;
        r.floors.set(el, { near: null, fixed: null });
        r.io.observe(el);
    }

    function unregister(el) {
        const r = run;
        if (!r) return;
        r.io.unobserve(el);
        r.floors.delete(el);
        r.pending.delete(el);
        if (r.resting.delete(el)) strip(el);
    }

    /** 摘掉休息态，不留类名和内联样式 */
    function strip(el) {
        el.classList.remove(REST_CLASS);
        el.style.removeProperty(HEIGHT_VAR);
        if (el.getAttribute('style') === '') el.removeAttribute('style');
        if (el.getAttribute('class') === '') el.removeAttribute('class');
    }

    /** 最后几楼 */
    function tailOf(chat) {
        const tail = [];
        for (let node = chat.lastElementChild; node && tail.length < KEEP_TAIL; node = node.previousElementSibling) {
            if (isFloor(node)) tail.push(node);
        }
        return tail;
    }

    function mediaPlaying(el) {
        for (const media of el.querySelectorAll('audio, video')) {
            if (media instanceof HTMLMediaElement && !media.paused && !media.ended) return true;
        }
        return false;
    }

    /**
     * 这一楼里有没有固定定位的元素（一旦休息，固定层会被关进这一楼自己的盒子里裁掉）。
     * 只在要进入休息前查，查过的记住；这一楼里的元素个数变了、或美化换过了才重查。
     */
    function hasFixed(el, state) {
        const r = run;
        const all = el.getElementsByTagName('*');
        const count = all.length;
        if (state.fixed && state.fixed.count === count && state.fixed.epoch === r.epoch) return state.fixed.value;
        const started = now();
        let value = false;
        for (const pseudo of ['::before', '::after']) {
            if (getComputedStyle(el, pseudo).position === 'fixed') value = true;
        }
        for (let i = 0; i < count && !value; i++) {
            if (getComputedStyle(all[i]).position === 'fixed') value = true;
        }
        state.fixed = { count, epoch: r.epoch, value };
        stats.fixedChecks++;
        stats.fixedMs += now() - started;
        return value;
    }

    /** 永不休息的楼（只读，不写） */
    function exempt(el, state, tail) {
        if (el.getAttribute('mesid') === '0') return true;             // 开场白：常带全屏背景层、悬浮挂件、共用样式
        if (tail.includes(el)) return true;                            // 最后几楼，含正在流式生成的那一楼
        if (el.classList.contains('selected')) return true;            // 官方删除模式的选中态
        if (el.querySelector('.edit_textarea, .reasoning_edit_textarea')) return true; // 正在编辑
        if (el.contains(document.activeElement)) return true;          // 里面有焦点（别的编辑框、输入框、按钮）
        if (mediaPlaying(el)) return true;
        if (hasFixed(el, state)) return true;
        return false;
    }

    /** 这一楼内容盒的高度（占位高度要的就是它）；没画出来返回 0 */
    function contentHeight(el) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none') return 0;
        let h = parseFloat(cs.height);
        if (!(h > 0)) return 0;
        if (cs.boxSizing === 'border-box') {
            h -= (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
                + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        }
        return h > 0 ? h : 0;
    }

    // ---------- 稳住画面 ----------

    /**
     * 记下此刻的参照：贴着底就记「贴底」，否则记屏幕最上面那一楼的顶边位置。
     * @param {Iterable<HTMLElement>} [extra] 正要醒来的楼（大幅跳转后屏幕上可能全是它们）
     */
    function snapshot(extra) {
        const r = run;
        const chat = r.chat;
        if (chat.scrollTop >= chat.scrollHeight - chat.clientHeight - 2) return { bottom: true };
        const chatTop = chat.getBoundingClientRect().top;
        let anchor = null;
        let anchorTop = Infinity;
        const consider = (el) => {
            const rect = el.getBoundingClientRect();
            if (rect.height === 0 || rect.bottom <= chatTop + 1) return;
            if (rect.top < anchorTop) { anchor = el; anchorTop = rect.top; }
        };
        for (const [el, state] of r.floors) if (state.near) consider(el);
        if (extra) for (const el of extra) consider(el);
        return anchor ? { bottom: false, anchor, offset: anchorTop - chatTop } : null;
    }

    /** 高度变过之后量一下：参照被顶走了多少（贴底的情况返回离底多远）。只读 */
    function drift(snap) {
        const r = run;
        if (!snap || !r) return 0;
        const chat = r.chat;
        if (snap.bottom) return Math.max(0, chat.scrollHeight - chat.clientHeight - chat.scrollTop);
        if (!snap.anchor.isConnected) return 0;
        return snap.anchor.getBoundingClientRect().top - chat.getBoundingClientRect().top - snap.offset;
    }

    /**
     * 把滚动位置补上 delta。滚动位置只能落在整像素上：没补上的零头记着，下次一起补，免得一批批攒成看得见的偏移。
     */
    function shift(delta, plain = false) {
        const r = run;
        const chat = r.chat;
        if (plain) r.carry = 0;
        const want = delta + r.carry;
        if (Math.abs(want) > SHIFT_MIN) {
            const before = chat.scrollTop;
            chat.scrollTop = before + want;
            r.carry = Math.max(-1, Math.min(1, want - (chat.scrollTop - before)));
            stats.shifts++;
        } else {
            r.carry = want;
        }
    }

    /** 高度变过之后，立刻把参照放回原处 */
    function settle(snap) {
        const r = run;
        if (!snap || !r) return;
        shift(drift(snap));
    }

    /** 浏览器自己的滚动锚定在聊天区上管不管用 */
    function nativeAnchoring() {
        const r = run;
        try {
            return CSS.supports('overflow-anchor', 'auto') && getComputedStyle(r.chat).overflowAnchor !== 'none' && r.chat.scrollTop > 0;
        } catch {
            return false;
        }
    }

    /**
     * 楼层醒来之后的补位。
     * 浏览器自己有滚动锚定时先让它来：它在下一次排版时调整滚动位置，而且不会打断正在进行的平滑滚动（官方的跳转楼层就是平滑滚动）。
     * 我们在同一帧排版之后、画出来之前复查一次：滚动位置没被动过，就说明浏览器没管，这时自己补。
     * 浏览器没有滚动锚定（或聊天区关掉了它）时，当场自己补。
     */
    function settleAfterWake(snap, first) {
        const r = run;
        if (!snap || !r) return;
        const delta = drift(snap);
        if (!r.verifier || !nativeAnchoring()) { shift(delta); return; }
        if (Math.abs(delta) <= SHIFT_MIN && !r.owed) return; // 不到半像素：浏览器自己会管，零头不用我们记
        if (r.owed) r.owed.delta += delta;
        else r.owed = { top: r.chat.scrollTop, delta };
        r.verifier.observe(first); // 新观察的元素在下一帧排版之后必定通知一次
    }

    function verifyAfterLayout() {
        const r = run;
        if (!r) return;
        r.verifier.disconnect();
        const owed = r.owed;
        r.owed = null;
        if (!owed) return;
        if (Math.abs(r.chat.scrollTop - owed.top) < SHIFT_MIN) shift(owed.delta, true); // 没人动过滚动位置：浏览器没管，自己补
    }

    /**
     * 刚醒来的楼，样式是从「休息前」直接跳到「现在」的：带过渡效果（transition）的属性会从旧值慢慢走到新值，
     * 这时量到的高度是半路上的。先让浏览器把样式算出来，再把这些楼里正在走的过渡直接走完，之后量到的才是最终高度。
     * 只动过渡（CSSTransition），不动循环动画。
     */
    function finishTransitions(list) {
        const r = run;
        void r.chat.scrollHeight; // 读：让浏览器把刚醒来的楼排出来（过渡在这一刻开始）
        if (typeof CSSTransition !== 'function') return;
        for (const el of list) {
            let running;
            try {
                running = el.getAnimations({ subtree: true });
            } catch {
                return;
            }
            for (const animation of running) {
                if (animation instanceof CSSTransition) {
                    try { animation.finish(); } catch { /* 走不完的就随它 */ }
                }
            }
        }
    }

    /** 让一批楼醒来，并在同一刻把画面补回去 */
    function wake(list) {
        const r = run;
        const targets = list.filter(el => r.resting.has(el));
        if (!targets.length) return;
        const snap = snapshot(targets);                     // 读
        for (const el of targets) {                         // 写
            r.resting.delete(el);
            strip(el);
            stats.wakes++;
        }
        finishTransitions(targets);                         // 读（排版）＋ 把过渡走完
        settleAfterWake(snap, targets[0]);                  // 再读一次；补位交给浏览器的滚动锚定，或自己补
    }

    // ---------- 进入休息 ----------

    function scheduleRest() {
        const r = run;
        if (!r || r.restTimer) return;
        r.restTimer = idle(guard('rest', processRest), 300);
    }

    /**
     * 一批：先量（谁能休息、现在多高），再写。每次写入都会引出一次整页重绘，楼多时一次就要几百毫秒，
     * 所以积压很多时不能一小批一小批地写：先把量到的攒在 r.measured 里，分很多段量完，最后一次写完。
     * 写之前先看聊天区停没停：跳转的平滑滚动正在走的时候写，会把它拖慢几百毫秒。
     */
    function processRest() {
        const r = run;
        if (!r) return;
        r.restTimer = 0;
        const started = now();
        const tail = tailOf(r.chat);
        if (!r.measured && r.pending.size > REST_BACKLOG) r.measured = new Map();
        const saving = r.measured !== null;
        let batch = r.measured || new Map();
        const canRest = (el, state) => state && state.near === false && !r.resting.has(el) && el.parentElement === r.chat && !exempt(el, state, tail);
        // 先读
        for (const el of r.pending) {
            r.pending.delete(el);
            if (!canRest(el, r.floors.get(el))) continue;
            const h = contentHeight(el);
            if (!h) continue;
            batch.set(el, h);
            if (saving ? now() - started > REST_SLICE_MS : batch.size >= REST_BATCH_MAX || now() - started > REST_BUDGET_MS) break;
        }
        if (saving && r.pending.size) { scheduleRest(); return; }
        if (saving) {
            const top = r.chat.scrollTop;
            if (top !== r.measuredTop) { // 和上次看的时候不一样：还在滚，过一会儿再看
                r.measuredTop = top;
                r.restTimer = window.setTimeout(guard('rest', processRest), REST_STILL_MS);
                return;
            }
            batch = new Map([...batch].filter(([el]) => canRest(el, r.floors.get(el)))); // 攒着的这段时间里可能滑到了附近、被选中、被删掉
            r.measured = null;
            r.measuredTop = null;
        }
        // 再写
        for (const [el, h] of batch) {
            el.style.setProperty(HEIGHT_VAR, `${h}px`);
            el.classList.add(REST_CLASS);
            r.resting.add(el);
            stats.rests++;
        }
        if (r.pending.size) scheduleRest();
    }

    /** 把所有「离得远、还醒着」的楼重新排进待休息（豁免条件变了之后用；真正的判断在空闲时做） */
    function sweep() {
        const r = run;
        if (!r) return;
        for (const [el, state] of r.floors) {
            if (state.near === false && !r.resting.has(el) && !r.measured?.has(el)) r.pending.add(el);
        }
        if (r.pending.size) scheduleRest();
    }

    /** 休息中的楼变成了「永不休息」（成了最后几楼、被选中、开始播放）：叫醒 */
    function wakeExempt() {
        const r = run;
        if (!r || !r.resting.size) return;
        const list = tailOf(r.chat).filter(el => r.resting.has(el));
        for (const el of r.resting) {
            if (el.classList.contains('selected') || el.getAttribute('mesid') === '0') list.push(el);
        }
        if (list.length) wake(list);
    }

    // ---------- Ctrl+Enter ----------

    /** 正处在一次 Ctrl+Enter 按键的派发过程中 */
    let hot = false;
    const EDITING = '.edit_textarea, .reasoning_edit_textarea';

    // 包一层 jQuery 的 :visible（:hidden 是它的反面，跟着走）。jQuery 会把编译过的选择器连同当时的判断函数一起记住，
    // 所以这一层在启动时就包好、一直留着；开关关着或不在那一下按键里时，原样转交给原来的函数。
    const pseudos = globalThis.jQuery?.expr?.pseudos;
    if (pseudos && typeof pseudos.visible === 'function' && !pseudos.visible.madeleine) {
        const original = pseudos.visible;
        const wrapped = function (elem) {
            if (hot && run && elem instanceof Element) {
                const floor = elem.closest(`.${REST_CLASS}`);
                if (floor && !floor.querySelector(EDITING)) return false;
            }
            return original.call(this, elem);
        };
        wrapped.madeleine = true;
        pseudos.visible = wrapped;
    }

    function onHotKey(event) {
        if (!(event.ctrlKey && event.key === 'Enter')) return;
        hot = true;
        setTimeout(() => { hot = false; }, 0);   // 保底：事件被别处拦下、到不了下面那个监听时
    }
    const coolDown = () => { hot = false; };

    // ---------- 收起「…」菜单 ----------

    /**
     * 点在菜单外面时，抢在官方前面收起开着的「…」菜单。步骤、动画和收完的内联样式照官方 script.js 里
     * $(document).on('click') 那一段，只是「…」按钮只在同一楼里找，不去问全部楼层。不拦事件，别的监听照常收到。
     */
    function closeMenus(event) {
        if (ctx().powerUserSettings?.expand_message_actions) return;
        if (event.target instanceof Element && event.target.closest('.extraMesButtons, .extraMesButtonsHint')) return;
        const open = document.querySelectorAll('.extraMesButtons.visible');
        if (!open.length) return;
        const $buttons = $(open);
        const $hints = $buttons.siblings('.extraMesButtonsHint').filter(':hidden');
        const duration = core?.animation_duration ?? 125;
        const easing = core?.animation_easing ?? 'ease-in-out';
        $buttons.removeClass('visible');
        $buttons.transition({
            opacity: 0,
            duration,
            easing,
            complete() {
                $buttons.hide();
                $hints.show().transition({
                    opacity: 0.3,
                    duration,
                    easing,
                    complete() { $hints.css('opacity', ''); },
                });
            },
        });
    }

    // ---------- 观察 ----------

    function onIntersect(entries) {
        const r = run;
        if (!r) return;
        stats.io++;
        const toWake = [];
        for (const entry of entries) {
            const el = entry.target;
            const state = r.floors.get(el);
            if (!state) continue;
            state.near = entry.isIntersecting;
            if (entry.isIntersecting) {
                r.pending.delete(el);
                if (r.resting.has(el)) toWake.push(el);
            } else if (!r.resting.has(el)) {
                r.pending.add(el);
            }
        }
        if (toWake.length) wake(toWake);
        if (r.pending.size) scheduleRest();
    }

    /** 缓冲区：上下各留多少像素。至少两屏聊天区高；并且要比浏览器自己恢复画面的范围大，保证总是我们先叫醒 */
    function wantedMargin() {
        const r = run;
        const chat = r.chat;
        const h = chat.clientHeight;
        if (!h) return 0;
        const rect = chat.getBoundingClientRect();
        const win = window.innerHeight || h;
        const gap = Math.max(0, rect.top, win - rect.bottom);
        return Math.ceil(Math.max(2 * h, 1.5 * win + gap + 120));
    }

    function buildObserver(margin) {
        const r = run;
        r.io?.disconnect();
        r.margin = margin;
        r.io = new IntersectionObserver(guard('intersect', onIntersect), { root: r.chat, rootMargin: `${margin}px 0px ${margin}px 0px`, threshold: 0 });
        for (const el of r.floors.keys()) r.io.observe(el);
    }

    /** 聊天区或窗口尺寸变了：缓冲区不够大（或大得离谱）就重建；聊天区变宽变窄则占位高度过期 */
    function onResize() {
        const r = run;
        if (!r) return;
        const margin = wantedMargin();
        if (margin && (margin > r.margin || margin < r.margin * 0.5)) buildObserver(margin);
    }

    function onMutations(records) {
        const r = run;
        if (!r) return;
        stats.mutations++;
        for (const record of records) {
            for (const node of record.removedNodes) if (isFloor(node) && node.parentElement !== r.chat) unregister(node);
            for (const node of record.addedNodes) if (isFloor(node) && node.parentElement === r.chat) register(node);
        }
        // 楼层增删后「最后几楼」换了人：新的最后几楼要醒着，原来的可以去休息
        wakeExempt();
        sweep();
    }

    /** 样式整体变过了（换主题、自定义样式变了、别的工具加减样式表）：「这一楼里有没有固定定位元素」要重查 */
    function bumpEpoch() {
        const r = run;
        if (r) r.epoch++;
    }

    /** 浏览器空闲时再做；没有 requestIdleCallback 的浏览器用短延时代替。返回值非零 */
    function idle(fn, timeout) {
        if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => fn(), { timeout });
        else setTimeout(fn, 60);
        return 1;
    }

    // ---------- 开和关 ----------

    function start() {
        if (run) return;
        const chat = document.getElementById('chat');
        if (!chat || !supported()) return;
        const abort = new AbortController();
        const r = run = {
            chat,
            abort,
            floors: new Map(),
            resting: new Set(),
            pending: new Set(),
            io: null,
            margin: 0,
            epoch: 0,
            restTimer: 0,
            measured: null,     // 积压很多时攒着的「楼 → 高度」；平时是 null
            measuredTop: null,
            carry: 0,
            owed: null,
            verifier: null,
            observers: [],
        };
        buildObserver(wantedMargin() || 2000);
        for (const node of chat.children) if (isFloor(node)) register(node);

        // 只看 #chat 的直接子节点增删
        const mo = new MutationObserver(guard('mutation', onMutations));
        mo.observe(chat, { childList: true });
        r.observers.push(mo);

        if (typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(guard('resize', onResize));
            ro.observe(chat);
            r.observers.push(ro);
            r.verifier = new ResizeObserver(guard('verify', verifyAfterLayout));
            r.observers.push(r.verifier);
        }
        const opt = { capture: true, passive: true, signal: abort.signal };
        window.addEventListener('resize', guard('resize', onResize), opt);

        // 豁免条件可能变了：删除模式的选中、播放开始或结束
        chat.addEventListener('click', guard('click', () => { wakeExempt(); sweep(); }), opt);
        document.addEventListener('click', guard('close menus', closeMenus), opt);
        // 官方的快捷键监听挂在 document 上：窗口的捕获阶段在它之前，窗口的冒泡阶段在它之后
        window.addEventListener('keydown', guard('hot key', onHotKey), opt);
        window.addEventListener('keydown', coolDown, { passive: true, signal: abort.signal });
        chat.addEventListener('play', guard('play', (e) => {
            const el = e.target instanceof Element ? e.target.closest('.mes') : null;
            if (el && r.resting.has(el)) wake([el]);
        }), opt);
        for (const type of ['pause', 'ended']) chat.addEventListener(type, guard('pause', sweep), opt);

        // 样式整体变了的时机（只用来让「有没有固定定位元素」重查；占位高度过期后不主动做任何事）
        document.addEventListener('change', guard('theme', (e) => {
            if (e.target instanceof Element && e.target.id === 'themes') bumpEpoch();
        }), opt);
        const custom = document.getElementById('custom-style');
        if (custom) {
            const styleMo = new MutationObserver(guard('style', bumpEpoch));
            styleMo.observe(custom, { childList: true, characterData: true, subtree: true });
            r.observers.push(styleMo);
        }
        // 别的工具往页面里加减样式表（<head> 的直接子节点增删）：楼层高度也可能跟着变
        const headMo = new MutationObserver(guard('head', (records) => {
            const touched = (node) => node instanceof HTMLStyleElement || node instanceof HTMLLinkElement;
            if (records.some(rec => [...rec.addedNodes, ...rec.removedNodes].some(touched))) bumpEpoch();
        }));
        headMo.observe(document.head, { childList: true });
        r.observers.push(headMo);
    }

    function stop() {
        const r = run;
        if (!r) return;
        try {
            const all = [...r.resting];
            const snap = all.length ? snapshot(all) : null;
            r.abort.abort();
            r.io?.disconnect();
            for (const observer of r.observers) observer.disconnect();
            r.pending.clear();
            for (const el of r.resting) strip(el);
            r.resting.clear();
            // 万一有漏网的（节点被别处搬动过）
            for (const el of r.chat.querySelectorAll(`.${REST_CLASS}`)) strip(el);
            if (all.length) finishTransitions(all);
            settle(snap);
        } finally {
            run = null;
            hot = false;
        }
    }

    const toggle = guard('toggle', (on) => { if (on) start(); else stop(); });
    if (api.isOn('lightChat')) guard('start', start)();
    return toggle;
}
