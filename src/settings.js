// Madeleine · 设置：读写 extension_settings.madeleine，扩展面板里的折叠栏，以及三项小功能的启动。
// 三项功能各自 try/catch，互不依赖；任何一项出错只 console.warn，不影响别的，也不影响「按角色找聊天」。

import { initProfilePreset } from './profile-preset.js';
import { initReloadToast } from './reload-toast.js';
import { initChatGuard } from './chat-guard.js';

const LOG = '[Madeleine]';
const KEY = 'madeleine';

/** 所有界面文案集中在这里，方便整体替换。 */
export const TEXT = {
    drawerTitle: 'Madeleine',
    switches: {
        profileNoPreset: {
            label: '切换连接配置时不换预设',
            hint: '换连接配置时只切接口和模型，保留当前预设；新建或更新配置时也不绑定预设。',
        },
        quietReloadToast: {
            label: '预设未变时不弹重载提示',
            hint: '只在预设真的换了时才弹「重新加载聊天以使正则生效」，避免切配置时误触刷新。',
        },
        chatGuard: {
            label: '防止聊天被开场白覆盖',
            hint: '网络波动导致读取聊天失败时自动重试；仍失败则暂停保存，防止原记录被开场白覆盖。',
        },
    },
    profileStripped: (n) => `已解绑 ${n} 份连接配置里的预设（关闭此开关可恢复）`,
    profileNothingToStrip: '已开启：今后切换或保存连接配置不会改动当前预设',
    profileRestored: (n) => `已恢复 ${n} 份连接配置的预设`,
    guardTitle: '原聊天记录安全，没有被覆盖',
    guardBody: '刚才没能读出历史消息，屏幕上暂时看不到之前的楼层。你原本的聊天完好无损。恢复之前已暂停这份聊天的保存，请先不要继续发消息。',
    guardRetry: '重新读取聊天',
    guardReload: '刷新页面',
    guardRetryFailed: '网络还没恢复，原记录依然安全，稍后再试。',
    guardPlaceholder: '防覆盖保护中，请先恢复聊天',
    guardBlockedReason: 'Madeleine 暂停了这份聊天的保存：它刚才没有读出来，现在保存会把原记录覆盖掉。',
};

const SWITCH_KEYS = ['profileNoPreset', 'quietReloadToast', 'chatGuard'];

const DEFAULTS = {
    profileNoPreset: false,
    quietReloadToast: true,
    chatGuard: true,
};

const ctx = () => SillyTavern.getContext();

/** 取设置对象（就是 extension_settings.madeleine 本身），缺的键补默认值。 */
export function getSettings() {
    const all = ctx().extensionSettings;
    if (!all[KEY] || typeof all[KEY] !== 'object' || Array.isArray(all[KEY])) all[KEY] = {};
    const s = all[KEY];
    for (const k of SWITCH_KEYS) {
        if (typeof s[k] !== 'boolean') s[k] = DEFAULTS[k];
    }
    if (!s.profilePresetBackup || typeof s.profilePresetBackup !== 'object' || Array.isArray(s.profilePresetBackup)) {
        s.profilePresetBackup = {};
    }
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

/** 各功能登记的「开关被用户拨动」回调 */
const toggleHandlers = {};

/** 交给三项功能用的小接口：它们不直接 import 本文件。 */
const api = {
    TEXT,
    LOG,
    ctx,
    settings: getSettings,
    save: saveSettings,
    isOn: (key) => getSettings()[key] === true,
};

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function onSwitchChanged(key, on) {
    const s = getSettings();
    s[key] = on;
    saveSettings();
    try {
        toggleHandlers[key]?.(on);
    } catch (error) {
        console.warn(LOG, `toggle ${key} failed`, error);
    }
}

function mountPanel() {
    const host = document.getElementById('extensions_settings2');
    if (!host || document.getElementById('madeleine_settings')) return;
    const s = getSettings();

    const wrap = el('div', 'madeleine-settings');
    wrap.id = 'madeleine_settings';
    // 官方的 inline-drawer 结构和类名：展开收起由酒馆自己的委托点击处理
    const drawer = el('div', 'inline-drawer');
    const header = el('div', 'inline-drawer-toggle inline-drawer-header');
    header.append(el('b', '', TEXT.drawerTitle), el('div', 'inline-drawer-icon fa-solid fa-circle-chevron-down down'));
    const content = el('div', 'inline-drawer-content');

    for (const key of SWITCH_KEYS) {
        const row = el('div', 'madeleine-setting');
        row.dataset.key = key;
        const id = `madeleine_setting_${key}`;
        const label = el('label', 'checkbox_label');
        label.htmlFor = id;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.checked = s[key] === true;
        input.addEventListener('change', () => onSwitchChanged(key, input.checked));
        label.append(input, el('span', 'madeleine-setting-label', TEXT.switches[key].label));
        row.append(label, el('small', 'madeleine-setting-hint', TEXT.switches[key].hint));
        content.append(row);
    }

    drawer.append(header, content);
    wrap.append(drawer);
    host.append(wrap);
}

/** index.js 只调这一个。 */
export function initExtras() {
    try {
        getSettings();
    } catch (error) {
        console.warn(LOG, 'settings unavailable', error);
        return;
    }
    const features = [
        ['profileNoPreset', initProfilePreset],
        ['quietReloadToast', initReloadToast],
        ['chatGuard', initChatGuard],
    ];
    for (const [key, init] of features) {
        try {
            const handler = init(api);
            if (typeof handler === 'function') toggleHandlers[key] = handler;
        } catch (error) {
            console.warn(LOG, `${key} init failed`, error);
        }
    }
    try {
        mountPanel();
    } catch (error) {
        console.warn(LOG, 'settings panel failed', error);
    }
}
