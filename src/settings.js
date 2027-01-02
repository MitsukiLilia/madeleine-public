// Madeleine · 设置：读写 extension_settings.madeleine，扩展面板里的折叠栏，以及各项小功能的启动。
// 各项功能各自 try/catch，互不依赖；任何一项出错只 console.warn，不影响别的，也不影响「按角色找聊天」。

import { initProfilePreset } from './profile-preset.js';
import { initPresetKeepApi } from './preset-keep-api.js';
import { initReloadToast } from './reload-toast.js';
import { initChatGuard } from './chat-guard.js';
import { initDirectOpen } from './direct-open.js';
import { initNoAutoKeyboard } from './no-auto-keyboard.js';
import { initSteadyEdit } from './steady-edit.js';
import { initSteadyJump } from './steady-jump.js';
import { initLightChat } from './light-chat.js';
import { initPromptsFirst } from './prompts-first.js';
import { initWiQuickOpen } from './wi-quick-open.js';
import { initWiReplace } from './wi-replace.js';
import { initWiGlobalPicker } from './wi-global-picker.js';
import { initKeepAwake } from './keep-awake.js';
import { initCharDeleteWi } from './char-delete-wi.js';
import { initPresetUpdate } from './preset-update.js';
import { initFabDock } from './fab-dock.js';
import { initThemeScripts } from './theme-scripts.js';
import { initScriptUpdate } from './script-update.js';

const LOG = '[Madeleine]';
const KEY = 'madeleine';

/** 所有界面文案集中在这里，方便整体替换。 */
export const TEXT = {
    drawerTitle: 'Madeleine',
    groups: {
        chats: '存档保护与打开',
        presets: '配置与预设',
        mobile: '输入、编辑与跳转',
        ui: '界面与流畅度',
        world: '世界书',
    },
    switches: {
        welcomeWall: {
            label: '欢迎页按角色找聊天',
            hint: '在欢迎页加「按角色｜群聊｜最近」页签，按角色找回任意一份旧聊天。和当前主题的欢迎页不搭时可以关掉。',
        },
        profileNoPreset: {
            label: '切换连接配置时不换预设',
            hint: '换连接配置时只切接口和模型，保留当前预设；新建或更新配置时也不绑定预设。其他扩展借用连接配置发请求时，也不再带上那份预设的温度等参数。',
        },
        presetKeepApi: {
            label: '切换预设时不换 API',
            hint: '换对话补全预设时只换提示词和参数，保留当前的接口、模型和接口地址（替你把预设面板上的链条图标保持在断开状态）。「提示词后处理」也算连接设置，开着时预设带不动它。',
        },
        quietReloadToast: {
            label: '预设未变时不弹重载提示',
            hint: '只在预设真的换了时才弹「重新加载聊天以使正则生效」，避免切配置时误触刷新。',
        },
        chatGuard: {
            label: '防止聊天被开场白覆盖',
            hint: '网络波动导致读取聊天失败时自动重试；仍失败则暂停保存，防止单人或群聊的原记录被覆盖（酒馆 1.20 起由酒馆自己拦，这里只负责重试）。',
        },
        directOpen: {
            label: '直接打开点选的聊天存档',
            hint: '点「最近聊天」或按角色存档时直达那一份，不用先等上次的聊天加载一遍（群聊保持原样）。',
        },
        noAutoKeyboard: {
            label: '不自动弹出手机软键盘',
            hint: '仅手机生效。进入聊天、打开「管理聊天文件」、用命令跳转楼层时不自动弹键盘，轻点输入框才弹出。',
        },
        sendDropKeyboard: {
            label: '发送后收起软键盘',
            hint: '仅手机生效。点发送后自动收起键盘，轻点输入框才再弹出。',
        },
        steadyEdit: {
            label: '编辑楼层时画面不乱跳',
            hint: '仅手机生效。编辑消息、收放键盘、保存或取消时稳住画面，不让正在改的那一楼被顶走；手动滑动时不争抢。',
        },
        steadyJump: {
            label: '跳转楼层后停在目标楼',
            hint: '用 /chat-jump 跳转时，滑到半路被打断的话，把画面补到目标楼。',
        },
        lightChat: {
            label: '长聊天与切换美化提速',
            hint: '远离屏幕的楼层暂缓画面排版，滑到附近前自动恢复；楼层与上下文完整保留，长聊天滑动和打字也更轻快。',
        },
        presetUpdate: {
            label: '更新预设时保留填写的设置',
            hint: '在对话补全预设的导入按钮旁加「导入新版本」：选新版本文件导入，把当前预设里酒馆助手脚本填过的内容带过去，完成后可选择删除旧版。',
        },
        themeScripts: {
            label: '美化绑定配套脚本',
            hint: '在「用户设置 → 界面主题」下方为当前美化绑定酒馆助手脚本：切到该美化时自动开启，切走自动关闭，删除美化时询问是否一并清理。（关闭此开关后停止自动切换，已有脚本保持当时状态。）',
        },
        scriptUpdate: {
            label: '更新脚本时保留数据',
            hint: '在酒馆助手「全局脚本」「角色脚本」每条脚本的删除按钮前加「导入新版本」：选新版本文件，新版放在旧版正下方，带上旧版存在脚本里的数据和开关状态，完成后可选择删除旧版。需配合酒馆助手。',
        },
        promptsFirst: {
            label: '预设提示词列表排在前面',
            hint: '对话补全预设面板里，把提示词列表提到前面；采样参数、偏置预设等其余设置收进列表上方的折叠条，点开再看。',
        },
        wiGlobalPicker: {
            label: '全局世界书看得见、不误触',
            hint: '把容易误触的多选小框换成已开启标签，点「更改」再勾选；顶栏世界书图标上显示开着几本。',
        },
        keepAwake: {
            label: '生成回复时保持亮屏',
            hint: '等回复时不自动熄屏，避免锁屏后连接断开、回复只写到一半；生成结束或停止后立即恢复。浏览器不支持时自动跳过。',
        },
        fabDock: {
            label: '收纳悬浮按钮',
            hint: '将多个插件的悬浮球合并为一颗，有新消息或提醒时汇总显示红点（仅 1 个时不额外收纳）。关闭后立即恢复原样。',
        },
        charDeleteWi: {
            label: '删除角色卡时询问清理世界书',
            hint: '删卡后列出它绑定的世界书供勾选删除，别处还在用的默认不勾；顺带清掉残留的绑定记录。',
        },
        wiQuickOpen: {
            label: '世界书条目点开更快',
            hint: '去掉展开与收起动画，点开立现，减轻同时展开多条时的卡顿。',
        },
        wiReplace: {
            label: '世界书查找替换',
            hint: '在条目列表上方增加查找替换栏（默认收起），可预览命中并整本替换，替换后可撤销一次。',
        },
    },
    directOpening: '正在打开…',
    directMissing: '没有找到这份聊天，可能已改名或删除',
    directBusy: '酒馆正在生成或保存，等它停下来再点一次',
    directNoCharacter: '找不到这个角色，可能刚被删掉或改了名。',
    directFailed: '没能打开这份聊天，请再试一次',
    profileStripped: (n) => `已解绑 ${n} 份连接配置里的预设（关闭此开关可恢复）`,
    profileNothingToStrip: '已开启：今后切换或保存连接配置不会改动当前预设',
    profileRestored: (n) => `已恢复 ${n} 份连接配置的预设`,
    keepApiOn: '已开启：今后切换预设不会改动当前的接口和模型',
    keepApiOff: (linked) => (linked ? '已恢复：切换预设时会一并换上预设里存的接口和模型' : '已关闭；链条图标在开启前就是断开的，保持不变'),
    keepApiYield: '你点亮了链条图标，「切换预设时不换 API」已自动关闭',
    guardTitle: '原聊天记录安全，没有被覆盖',
    guardBody: '刚才没能读出历史消息，屏幕上暂时看不到之前的楼层。你原本的聊天完好无损。恢复之前已暂停这份聊天的保存，请先不要继续发消息。',
    guardRetry: '重新读取聊天',
    guardReload: '刷新页面',
    guardRetryFailed: '网络还没恢复，原记录依然安全，稍后再试。',
    guardPlaceholder: '防覆盖保护中，请先恢复聊天',
    guardBlockedReason: 'Madeleine 暂停了这份聊天的保存：它刚才没有读出来，现在保存会把原记录覆盖掉。',
};

/** 设置栏的五组，单层全部展开；每组上面一行小标题 */
const GROUPS = [
    { id: 'chats', keys: ['welcomeWall', 'chatGuard', 'directOpen'] },
    { id: 'presets', keys: ['profileNoPreset', 'presetKeepApi', 'quietReloadToast', 'promptsFirst', 'presetUpdate', 'themeScripts', 'scriptUpdate'] },
    { id: 'mobile', keys: ['noAutoKeyboard', 'sendDropKeyboard', 'steadyEdit', 'steadyJump'] },
    { id: 'ui', keys: ['lightChat', 'keepAwake', 'fabDock'] },
    { id: 'world', keys: ['wiGlobalPicker', 'charDeleteWi', 'wiQuickOpen', 'wiReplace'] },
];

const SWITCH_KEYS = GROUPS.flatMap(g => g.keys);

const DEFAULTS = {
    welcomeWall: true,
    chatGuard: true,
    directOpen: true,
    profileNoPreset: false,
    presetKeepApi: false,
    quietReloadToast: true,
    noAutoKeyboard: true,
    sendDropKeyboard: true,
    steadyEdit: true,
    steadyJump: true,
    lightChat: true,
    promptsFirst: false,
    presetUpdate: true,
    themeScripts: true,
    scriptUpdate: true,
    wiGlobalPicker: true,
    keepAwake: true,
    fabDock: true,
    charDeleteWi: true,
    wiQuickOpen: true,
    wiReplace: true,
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
/** 各功能登记的「在自己那一行开关下面再挂点东西」回调（fabDock、themeScripts） */
const rowExtras = {};

/** 「是不是手机」用酒馆官方的判断（getContext().isMobile，按浏览器标识认手机和平板）；只问一次。 */
let mobile = null;
function isMobile() {
    if (mobile === null) {
        try {
            const fn = ctx().isMobile;
            mobile = typeof fn === 'function' ? fn() === true : false;
        } catch (error) {
            console.warn(LOG, 'isMobile unavailable', error);
            mobile = false;
        }
    }
    return mobile;
}

/** 交给各项功能用的小接口：它们不直接 import 本文件。 */
const api = {
    isMobile,
    TEXT,
    LOG,
    ctx,
    settings: getSettings,
    save: saveSettings,
    isOn: (key) => getSettings()[key] === true,
    /** 功能自己把自己的开关拨回关：改设置、保存、设置栏上的勾跟着掉；不触发「被用户拨动」的回调 */
    turnOff(key) {
        getSettings()[key] = false;
        saveSettings();
        const input = document.getElementById(`madeleine_setting_${key}`);
        if (input instanceof HTMLInputElement) input.checked = false;
    },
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

    for (const group of GROUPS) {
        const box = el('div', 'madeleine-setting-group');
        box.dataset.group = group.id;
        box.append(el('div', 'madeleine-setting-group-title', TEXT.groups[group.id]));
        for (const key of group.keys) {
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
            try {
                rowExtras[key]?.(row);
            } catch (error) {
                console.warn(LOG, `settings row ${key} failed`, error);
            }
            box.append(row);
        }
        content.append(box);
    }

    drawer.append(header, content);
    wrap.append(drawer);
    host.append(wrap);
}

/**
 * index.js 只调这一个。
 * @param {Record<string, (on: boolean) => void>} [external] index.js 自己管的开关（目前只有 welcomeWall）被拨动时的回调
 * @returns {{ directOpen: object|null }} 交还给 index.js 用的东西：「直接打开」的入口（没起来就是 null）
 */
export function initExtras(external = {}) {
    const handles = { directOpen: null };
    for (const [key, fn] of Object.entries(external || {})) {
        if (typeof fn === 'function') toggleHandlers[key] = fn;
    }
    try {
        getSettings();
    } catch (error) {
        console.warn(LOG, 'settings unavailable', error);
        return handles;
    }
    const features = [
        ['profileNoPreset', initProfilePreset],
        ['presetKeepApi', initPresetKeepApi],
        ['quietReloadToast', initReloadToast],
        ['chatGuard', initChatGuard],
        ['directOpen', initDirectOpen],
        ['noAutoKeyboard', initNoAutoKeyboard],
        ['steadyEdit', initSteadyEdit],
        ['steadyJump', initSteadyJump],
        ['lightChat', initLightChat],
        ['promptsFirst', initPromptsFirst],
        ['wiQuickOpen', initWiQuickOpen],
        ['wiReplace', initWiReplace],
        ['wiGlobalPicker', initWiGlobalPicker],
        ['keepAwake', initKeepAwake],
        ['charDeleteWi', initCharDeleteWi],
        ['presetUpdate', initPresetUpdate],
        ['fabDock', initFabDock],
        ['themeScripts', initThemeScripts],
        ['scriptUpdate', initScriptUpdate],
    ];
    for (const [key, init] of features) {
        try {
            const result = init(api);
            if (typeof result === 'function') toggleHandlers[key] = result;
            else if (result && typeof result === 'object') {
                if (typeof result.onToggle === 'function') toggleHandlers[key] = result.onToggle;
                if (typeof result.mountRow === 'function') rowExtras[key] = result.mountRow;
                if (key in handles) handles[key] = result;
            }
        } catch (error) {
            console.warn(LOG, `${key} init failed`, error);
        }
    }
    try {
        mountPanel();
    } catch (error) {
        console.warn(LOG, 'settings panel failed', error);
    }
    return handles;
}
