// Madeleine · 切换预设时不换 API。
// 官方对话补全预设面板上有个链条图标（#bind_preset_to_connection）：亮着时，切预设会把预设里存的来源、模型、
// 接口地址等连接字段一起套上来。这项功能只替用户把它保持在断开的状态：
//   拨开开关：记下链条此刻的状态，亮着就关掉；拨关：恢复成记下的状态；
//   页面加载时发现它又亮着（比如别的设备同步来的设置）：静默关掉；
//   用户亲手点亮它：听用户的，把这个开关自动拨回关。
// 关和开都通过官方的那个复选框，由官方自己的监听改设置和保存；不直接写官方的设置，不替换任何官方函数。
// 页面上没有这个复选框时什么都不做。

const KEY = 'presetKeepApi';
const BACKUP = 'presetKeepApiLink'; // 拨开之前链条亮不亮，存在插件设置里

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void} 开关被用户拨动时的回调
 */
export function initPresetKeepApi(api) {
    const { TEXT, LOG, ctx } = api;

    /** @returns {HTMLInputElement|null} */
    function linkBox() {
        const box = document.getElementById('bind_preset_to_connection');
        return box instanceof HTMLInputElement ? box : null;
    }

    /** 替用户拨链条。官方的监听是用 jQuery 挂的；jQuery 触发的 input 不会惊动下面的原生监听，所以不会误当成用户亲手点的 */
    function setLink(box, on) {
        if (box.checked === on) return;
        $(box).prop('checked', on).trigger('input');
    }

    /** 断开链条；没有记录时先记下它此刻的状态 */
    function unlink(box) {
        const s = api.settings();
        if (typeof s[BACKUP] !== 'boolean') {
            s[BACKUP] = box.checked;
            api.save();
        }
        setLink(box, false);
    }

    // 用户亲手点（鼠标、触摸、键盘）时浏览器会发原生的 input
    linkBox()?.addEventListener('input', () => {
        try {
            const box = linkBox();
            if (!box?.checked || !api.isOn(KEY)) return;
            delete api.settings()[BACKUP];
            api.turnOff(KEY);
            toastr.info(TEXT.keepApiYield);
        } catch (error) {
            console.warn(LOG, 'preset link watch failed', error);
        }
    });

    const { eventSource, eventTypes } = ctx();
    if (eventTypes.APP_READY) {
        eventSource.on(eventTypes.APP_READY, () => {
            try {
                const box = linkBox();
                if (box && api.isOn(KEY)) unlink(box);
            } catch (error) {
                console.warn(LOG, 'preset link startup pass failed', error);
            }
        });
    }

    return (isOn) => {
        const box = linkBox();
        if (!box) return;
        const s = api.settings();
        if (isOn) {
            delete s[BACKUP]; // 以这一次拨开之前的状态为准
            unlink(box);
            toastr.info(TEXT.keepApiOn);
        } else {
            const linked = s[BACKUP] === true;
            delete s[BACKUP];
            api.save();
            if (linked) setLink(box, true);
            toastr.info(TEXT.keepApiOff(linked));
        }
    };
}
