// Madeleine · 第五项：不自动弹出手机软键盘。
// 官方有几处「程序自己把焦点塞进输入框」，手机上每次都会带出软键盘。这里只管两个输入框：
// 发送框 #send_textarea 和「管理聊天文件」的搜索框 #select_chat_search。
// 做法只有两步，都在捕获阶段，不改任何原型、不改 jQuery：
//   1. 记下用户亲手的按下和按键；
//   2. 这两个输入框之一拿到焦点时，说不出是用户要的，就立刻让它失焦。
//
// 放行规则（满足任一条就不动它）：
//   甲. 最近 1.5 秒内，用户的手指（或鼠标）按在这个输入框上。
//   乙. 最近 0.4 秒内有一次真实的按键（Tab 切入、外接键盘的快捷键或打字）。
//   丙. 这个输入框上一次的焦点是放行的，并且失焦还不到 1.5 秒
//       （打着字点了发送／重新生成／继续，官方把焦点放回来：不用每发一条就重新点一次输入框）。
// 例外（跳转楼层）：在发送框里打 /chat-jump（或别名 /chat-scrollto、/floor-teleport）再发送时，
//   官方「输入栏保持焦点」的逻辑会把焦点还给发送框，键盘就一直开着挡住刚跳到的楼层。
//   所以这一下发送之后让发送框失焦，并在随后的 2.5 秒内不按甲乙丙放行对它的程序聚焦；
//   用户再亲手按一下发送框，例外立刻结束。普通消息和别的斜杠命令不受影响。
// 已经在输入框里打字时，后续的程序聚焦不会再产生「拿到焦点」的事件，所以不会被踢掉。
// 点编辑楼层后聚焦编辑框不在这两个输入框之列，不拦。
//
// 另一个开关「发送后收起软键盘」（sendDropKeyboard，仅手机）也住在这里，用的是同一个「发完让发送框失焦」的动作：
//   开着时，不管发的是什么，点发送（或回车发送）之后都让发送框失焦，随后 2.5 秒内不放行对它的程序聚焦；
//   用户再亲手按一下发送框，键盘照常弹出。它不依赖上面那个开关，两个可以各开各的。
//   只认发送这一下；重新生成、继续不在其列，仍按规则丙。

const TARGET_IDS = ['send_textarea', 'select_chat_search'];
const PRESS_MS = 1500;
const KEY_MS = 400;
const RETURN_MS = 1500;
const DROP_MS = 2500;
const JUMP_RE = /^\s*\/(?:chat-jump|chat-scrollto|floor-teleport)(?:\s|$)/i;

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initNoAutoKeyboard(api) {
    const { LOG, ctx } = api;

    /** 用户最近一次按在哪个输入框上 */
    let press = { id: '', at: 0 };
    /** 最近一次真实按键的时间 */
    let keyAt = 0;
    /** 现在哪个输入框带着放行的焦点 */
    let heldId = '';
    /** 上一个带着放行焦点的输入框，以及它失焦的时间 */
    let released = { id: '', at: 0 };

    /** 刚发送过、这一下要收起键盘：这个时间之前不放行发送框的程序聚焦 */
    let dropUntil = 0;

    const active = () => api.isOn('noAutoKeyboard') && api.isMobile();
    /** 发送后的那一小段：发送框拿到的焦点一律收回（和 noAutoKeyboard 开没开无关） */
    const dropping = (id) => id === 'send_textarea' && Date.now() < dropUntil;

    function targetId(node) {
        if (!(node instanceof Element)) return '';
        return TARGET_IDS.includes(node.id) ? node.id : '';
    }

    function onPress(e) {
        if (!e.isTrusted) return;
        const id = targetId(e.target);
        press = id ? { id, at: Date.now() } : { id: '', at: 0 };
        if (id === 'send_textarea') dropUntil = 0; // 用户又亲手按了发送框：发送后的那一段结束
    }

    function allowed(id) {
        const now = Date.now();
        if (dropping(id)) return false;
        if (press.id === id && now - press.at <= PRESS_MS) return true;
        if (now - keyAt <= KEY_MS) return true;
        if (released.id === id && now - released.at <= RETURN_MS) return true;
        return false;
    }

    function onFocusIn(e) {
        try {
            const id = targetId(e.target);
            if (!id) return;
            if (!dropping(id) && (!active() || allowed(id))) {
                heldId = id;
                return;
            }
            const node = /** @type {HTMLElement} */ (e.target);
            node.blur();
            // 有的浏览器在同一轮里又把焦点还回来：下一帧再看一眼
            window.requestAnimationFrame(() => {
                try {
                    if (document.activeElement === node && heldId !== id && (dropping(id) || (active() && !allowed(id)))) node.blur();
                } catch (error) {
                    console.warn(LOG, 'keyboard guard recheck failed', error);
                }
            });
        } catch (error) {
            console.warn(LOG, 'keyboard guard failed', error);
        }
    }

    function onFocusOut(e) {
        const id = targetId(e.target);
        if (!id || heldId !== id) return;
        heldId = '';
        released = { id, at: Date.now() };
    }

    /** 「发送」这一下：开着「发送后收起软键盘」，或发送框里是跳转楼层的命令时，发完让它失焦 */
    function onSend() {
        try {
            if (!api.isMobile()) return;
            const box = document.getElementById('send_textarea');
            if (!(box instanceof HTMLTextAreaElement)) return;
            const always = api.isOn('sendDropKeyboard');
            const jump = api.isOn('noAutoKeyboard') && JUMP_RE.test(box.value);
            if (!always && !jump) return;
            dropUntil = Date.now() + DROP_MS;
            const drop = () => {
                try {
                    if (Date.now() < dropUntil && document.activeElement === box) box.blur();
                } catch (error) {
                    console.warn(LOG, 'keyboard guard: send blur failed', error);
                }
            };
            // 等官方这一轮处理完（它要读输入框、可能把焦点还回来）再收；命令执行是异步的，稍后再看两眼
            for (const ms of [0, 150, 600]) window.setTimeout(drop, ms);
        } catch (error) {
            console.warn(LOG, 'keyboard guard: send watch failed', error);
        }
    }

    function onKeyDown(e) {
        if (!e.isTrusted) return;
        keyAt = Date.now();
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || targetId(e.target) !== 'send_textarea') return;
        try {
            const sendOnEnter = ctx().shouldSendOnEnter;
            if (typeof sendOnEnter === 'function' && sendOnEnter()) onSend();
        } catch (error) {
            console.warn(LOG, 'keyboard guard: enter watch failed', error);
        }
    }

    function onClick(e) {
        if (e.target instanceof Element && e.target.closest('#send_but')) onSend();
    }

    const capture = { capture: true, passive: true };
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) document.addEventListener(type, onPress, capture);
    document.addEventListener('keydown', onKeyDown, capture);
    document.addEventListener('click', onClick, capture);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);

    return () => { /* 开关每次事件时现查，不需要装卸 */ };
}
