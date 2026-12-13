// Madeleine · 第一项：连接配置不带预设。
// 只动 extension_settings.connectionManager.profiles 里每份配置的 exclude 数组和 preset 字段，
// 做法和官方编辑弹窗里取消勾选「预设」一样：命令名进 exclude，配置对象上的同名字段删掉。
// 不碰别的字段，不替换任何官方函数。

const FIELD = 'preset';

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void} 开关被用户拨动时的回调
 */
export function initProfilePreset(api) {
    const { TEXT, LOG, ctx } = api;

    function profiles() {
        const list = ctx().extensionSettings?.connectionManager?.profiles;
        return Array.isArray(list) ? list : [];
    }

    /** 让一份配置不带预设。原本就排除了预设的不记、不动。返回这次有没有改它。 */
    function strip(profile) {
        if (!profile || typeof profile !== 'object' || !profile.id) return false;
        if (Array.isArray(profile.exclude) && profile.exclude.includes(FIELD)) return false;
        const backup = api.settings().profilePresetBackup;
        const name = typeof profile[FIELD] === 'string' ? profile[FIELD] : '';
        // 配置上此刻没有预设名（比如刚在编辑弹窗里重新勾上、还没点更新）时，不拿空值盖掉以前记下的名字
        if (name || !Object.hasOwn(backup, profile.id)) backup[profile.id] = name;
        if (!Array.isArray(profile.exclude)) profile.exclude = [];
        profile.exclude.push(FIELD);
        delete profile[FIELD];
        return true;
    }

    function stripAll() {
        let n = 0;
        for (const p of profiles()) {
            if (strip(p)) n++;
        }
        if (n) {
            api.save();
            refreshDetails();
        }
        return n;
    }

    /** 这份配置对应的 API 里，现在还有没有叫这个名字的预设。查不了（没有预设管理器）时当作没有。 */
    function presetExists(profile, name) {
        try {
            const apis = profile.mode === 'cc' ? ['openai'] : ['textgenerationwebui', 'kobold', 'novel'];
            return apis.some((apiId) => {
                const names = ctx().getPresetManager?.(apiId)?.getAllPresets?.();
                return Array.isArray(names) && names.includes(name);
            });
        } catch (error) {
            console.warn(LOG, 'preset lookup failed', error);
            return false;
        }
    }

    function restoreAll() {
        const s = api.settings();
        const backup = s.profilePresetBackup;
        let n = 0;
        for (const p of profiles()) {
            if (!p || !Object.hasOwn(backup, p.id)) continue;
            if (Array.isArray(p.exclude)) {
                const i = p.exclude.indexOf(FIELD);
                if (i !== -1) p.exclude.splice(i, 1);
            }
            // 备份里的预设现在还在才写回；已经不在的只把排除去掉
            if (backup[p.id] && presetExists(p, backup[p.id])) p[FIELD] = backup[p.id];
            n++;
        }
        // 备份里已被删除的配置随之丢弃
        s.profilePresetBackup = {};
        api.save();
        if (n) refreshDetails();
        return n;
    }

    /**
     * 连接配置面板里正显示着详情时，让它重画。
     * 官方没有导出重画函数；这里连点两下官方的「查看详情」按钮（收起再展开），由官方自己的逻辑重画。
     */
    function refreshDetails() {
        try {
            const content = document.getElementById('connection_profile_details_content');
            const button = document.getElementById('view_connection_profile');
            if (!content || !button || content.classList.contains('hidden')) return;
            button.click();
            button.click();
        } catch (error) {
            console.warn(LOG, 'profile details refresh failed', error);
        }
    }

    function onProfileSaved(profile) {
        try {
            if (!api.isOn('profileNoPreset')) return;
            if (strip(profile)) {
                api.save();
                refreshDetails();
            }
        } catch (error) {
            console.warn(LOG, 'profile auto-strip failed', error);
        }
    }

    const { eventSource, eventTypes } = ctx();
    const on = (name, fn) => { if (name) eventSource.on(name, fn); };
    // CREATED 带 (profile)，UPDATED 带 (oldProfile, profile)；发出时配置对象已经在 profiles 数组里
    on(eventTypes.CONNECTION_PROFILE_CREATED, (profile) => onProfileSaved(profile));
    on(eventTypes.CONNECTION_PROFILE_UPDATED, (_old, profile) => onProfileSaved(profile));
    on(eventTypes.CONNECTION_PROFILE_DELETED, (profile) => {
        try {
            const backup = api.settings().profilePresetBackup;
            if (profile?.id && Object.hasOwn(backup, profile.id)) {
                delete backup[profile.id];
                api.save();
            }
        } catch (error) {
            console.warn(LOG, 'profile backup cleanup failed', error);
        }
    });
    // 页面加载：开关开着就静默补一遍（别的设备同步过来的配置）
    on(eventTypes.APP_READY, () => {
        try {
            if (api.isOn('profileNoPreset')) stripAll();
        } catch (error) {
            console.warn(LOG, 'profile startup pass failed', error);
        }
    });

    return (isOn) => {
        if (isOn) {
            const n = stripAll();
            toastr.info(n ? TEXT.profileStripped(n) : TEXT.profileNothingToStrip);
        } else {
            const n = restoreAll();
            toastr.info(TEXT.profileRestored(n));
        }
    };
}
