// Madeleine · 第八项：跳转楼层后停在目标楼。
// 官方 /chat-jump（别名 /chat-scrollto、/floor-teleport）先按需加载更早的楼层，再对聊天区做一次平滑滚动。
// 平滑滚动途中页面高度一变（新加载的楼层还在排版），浏览器可能中止滚动，画面停在半路。
// 这里不碰官方命令：只在用户手打这条命令并发送之后，等聊天区的滚动停下来，看目标楼到位没有；
// 没到位就用即时滚动把它放到官方本来要放的位置（目标楼的顶边贴着聊天区可视区的顶边），最多校正三次。
// 用户自己滚动了、聊天换了、楼层号不对、目标楼始终没画出来：都直接放弃，不提示。

const JUMP_RE = /^\s*\/(?:chat-jump|chat-scrollto|floor-teleport)\s+(\d+)\s*$/i; // 只认手打的「命令 加 一个数字」
const MAX_MS = 6000;         // 总上限
const MIN_MS = 300;          // 发送后至少过这么久才下结论（命令是异步执行的）
const STILL_FRAMES = 12;     // 连续这么多帧滚动位置不变，算停下来了
const MAX_FIXES = 3;
// 容差：官方用带小数的坐标算目标位置，滚动位置落地时取整，再加上边框和缩放的零头，差几像素属正常
const TOLERANCE = 6;

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initSteadyJump(api) {
    const { LOG, ctx } = api;

    /** 正在看着的一次跳转 */
    let watch = null;

    const active = () => api.isOn('steadyJump');

    function stop() {
        if (watch?.frame) window.cancelAnimationFrame(watch.frame);
        watch = null;
    }

    /** 目标楼顶边相对聊天区可视区顶边的偏移；没画出来返回 null */
    function measure(chat, index) {
        const mes = chat.querySelector(`.mes[mesid="${index}"]`);
        if (!(mes instanceof HTMLElement)) return null;
        return mes.getBoundingClientRect().top - chat.getBoundingClientRect().top;
    }

    function inPlace(chat, offset) {
        if (Math.abs(offset) <= TOLERANCE) return true;
        // 目标楼靠近末尾、聊天区已经滚到底：再也上不去了，这就是官方能放到的位置
        return offset > 0 && chat.scrollTop >= chat.scrollHeight - chat.clientHeight - 2;
    }

    function tick() {
        const w = watch;
        if (!w) return;
        w.frame = 0;
        try {
            const chat = document.getElementById('chat');
            const elapsed = Date.now() - w.startedAt;
            if (!chat || !active() || elapsed > MAX_MS || ctx().getCurrentChatId() !== w.chatId) { stop(); return; }
            const top = chat.scrollTop;
            if (top !== w.lastTop) {
                w.lastTop = top;
                w.still = 0;
                w.okChecks = 0;
            } else {
                w.still++;
            }
            if (w.still >= STILL_FRAMES && elapsed >= MIN_MS) {
                const offset = measure(chat, w.index);
                if (offset !== null) {
                    if (inPlace(chat, offset)) {
                        // 到位了。再等一轮静止复查一次（官方的滚动可能还没开始，高度也可能还在变）
                        w.okChecks++;
                        if (w.okChecks >= 2) { stop(); return; }
                        w.still = 0;
                    } else if (w.fixes >= MAX_FIXES) {
                        stop();
                        return;
                    } else {
                        // 官方的算法：目标楼顶边相对聊天区顶边的距离，加上当前滚动位置
                        chat.scrollTop = offset + chat.scrollTop;
                        w.fixes++;
                        w.still = 0;
                        w.okChecks = 0;
                        w.lastTop = chat.scrollTop;
                    }
                }
            }
        } catch (error) {
            console.warn(LOG, 'steady jump failed', error);
            stop();
            return;
        }
        w.frame = window.requestAnimationFrame(tick);
    }

    /** 「发送」这一下：发送框里正好是一条跳转命令时，开始看着 */
    function onSend() {
        try {
            if (!active()) return;
            const box = document.getElementById('send_textarea');
            const chat = document.getElementById('chat');
            if (!(box instanceof HTMLTextAreaElement) || !chat) return;
            const match = JUMP_RE.exec(box.value);
            if (!match) return;
            const index = Number(match[1]);
            const c = ctx();
            if (!Number.isInteger(index) || !Array.isArray(c.chat) || index >= c.chat.length) return; // 楼层号不对：官方自己会提示
            stop();
            watch = { index, chatId: c.getCurrentChatId(), startedAt: Date.now(), lastTop: chat.scrollTop, still: 0, okChecks: 0, fixes: 0, frame: 0 };
            watch.frame = window.requestAnimationFrame(tick);
        } catch (error) {
            console.warn(LOG, 'steady jump: send watch failed', error);
        }
    }

    const capture = { capture: true, passive: true };
    document.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('#send_but')) onSend();
    }, capture);
    document.addEventListener('keydown', (e) => {
        if (!e.isTrusted || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing) return;
        if (!(e.target instanceof Element) || e.target.id !== 'send_textarea') return;
        try {
            const sendOnEnter = ctx().shouldSendOnEnter;
            if (typeof sendOnEnter === 'function' && sendOnEnter()) onSend();
        } catch (error) {
            console.warn(LOG, 'steady jump: enter watch failed', error);
        }
    }, capture);

    // 不跟手抢：用户自己滚动聊天区就放手
    function onUserScroll(e) {
        if (!watch) return;
        if (e.target instanceof Element && e.target.closest('#chat')) stop();
    }
    document.addEventListener('touchmove', onUserScroll, capture);
    document.addEventListener('wheel', onUserScroll, capture);

    return (isOn) => { if (!isOn) stop(); };
}
