// Madeleine · 第六项：编辑楼层时画面不乱跳。
// 以「正在编辑的那一楼」为锚：记下这一楼顶边相对聊天区可视区顶边的偏移，
// 只在两个时机把它放回去：进入编辑后的短窗口（键盘弹起的那一两秒），以及退出编辑（保存或取消）那一下。
// 窗口之外不干预；用户用手滚动聊天区（触摸移动、滚轮）后立刻放手。
// 不改任何原型，不拦别人对滚动位置的写入：只在自己的窗口里把聊天区的 scrollTop 调回去。

const ENTER_MS = 2000;       // 进入编辑后守多久
const EXIT_MAX_MS = 3000;    // 退出编辑：最多等官方这么久把这一楼重新画出来
const EXIT_SETTLE_MS = 700;  // 画出来之后再稳这么久（键盘收起、聊天区变高）
const TOLERANCE = 1;         // 差不到一像素就不写

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initSteadyEdit(api) {
    const { LOG } = api;

    /**
     * 正在进行的一次守护。
     * @type {{ kind: 'enter'|'exit', mes: HTMLElement, offset: number, until: number, settleFrom: number, frame: number }|null}
     */
    let hold = null;
    /** 本次编辑期间用户有没有自己滚过聊天区（滚过就不再在进入窗口里复位） */
    let userScrolled = false;
    /** 正在编辑的那一楼 */
    let editing = null;

    const active = () => api.isOn('steadyEdit') && api.isMobile();
    const chatEl = () => document.getElementById('chat');

    /** 这一楼顶边相对聊天区可视区顶边的偏移 */
    function offsetOf(mes) {
        const chat = chatEl();
        if (!chat || !mes.isConnected) return null;
        return mes.getBoundingClientRect().top - chat.getBoundingClientRect().top;
    }

    function stop() {
        if (hold?.frame) window.cancelAnimationFrame(hold.frame);
        hold = null;
    }

    function tick() {
        const h = hold;
        if (!h) return;
        h.frame = 0;
        try {
            const chat = chatEl();
            const now = Date.now();
            if (!chat || !h.mes.isConnected || !active()) { stop(); return; }
            if (h.kind === 'exit') {
                // 等官方把编辑框换回渲染好的正文，再稳一小段就收手
                const stillEditing = Boolean(h.mes.querySelector('.edit_textarea'));
                if (!stillEditing && !h.settleFrom) h.settleFrom = now;
                if (now > h.until || (h.settleFrom && now - h.settleFrom > EXIT_SETTLE_MS)) { stop(); return; }
            } else if (now > h.until) { stop(); return; }
            const current = offsetOf(h.mes);
            if (current !== null) {
                const delta = current - h.offset;
                if (Math.abs(delta) > TOLERANCE) chat.scrollTop += delta;
            }
        } catch (error) {
            console.warn(LOG, 'steady edit failed', error);
            stop();
            return;
        }
        h.frame = window.requestAnimationFrame(tick);
    }

    function start(kind, mes, offset, ms) {
        stop();
        hold = { kind, mes, offset, until: Date.now() + ms, settleFrom: 0, frame: 0 };
        hold.frame = window.requestAnimationFrame(tick);
    }

    // 进入、退出编辑：在官方处理之前（捕获阶段）记下这一楼此刻的位置
    document.addEventListener('click', (e) => {
        try {
            if (!e.isTrusted || !active()) return;
            const target = e.target instanceof Element ? e.target : null;
            if (!target) return;
            const button = target.closest('.mes_edit, .mes_edit_done, .mes_edit_cancel');
            if (!button) return;
            const mes = button.closest('#chat .mes');
            if (!(mes instanceof HTMLElement)) return;
            const offset = offsetOf(mes);
            if (offset === null) return;
            if (button.classList.contains('mes_edit')) {
                editing = mes;
                userScrolled = false;
                start('enter', mes, offset, ENTER_MS);
            } else {
                // 退出那一下以退出前一刻的位置为锚，用户之前滚没滚过都做这一次
                editing = null;
                userScrolled = false;
                start('exit', mes, offset, EXIT_MAX_MS);
            }
        } catch (error) {
            console.warn(LOG, 'steady edit: click handler failed', error);
        }
    }, true);

    // 不跟手抢：用户自己滚动聊天区就放手
    function onUserScroll(e) {
        if (!hold && !editing) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || !target.closest('#chat')) return;
        userScrolled = true;
        stop();
    }
    document.addEventListener('touchmove', onUserScroll, { capture: true, passive: true });
    document.addEventListener('wheel', onUserScroll, { capture: true, passive: true });

    return (isOn) => { if (!isOn) { stop(); editing = null; } };
}
