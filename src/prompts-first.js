// Madeleine · 第十一项：预设提示词列表排在前面。
// 只做一件事：开关开时给对话补全预设面板的容器加一个类名，关时摘掉。
// 排序全部由 style.css 里挂在这个类名下的规则完成（order），不搬节点，没有别的脚本逻辑。

const HOST_ID = 'ai_response_configuration';
const CLASS = 'madeleine-prompts-first';

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initPromptsFirst(api) {
    const { LOG } = api;

    function apply(on) {
        try {
            const host = document.getElementById(HOST_ID);
            if (!host) return;
            host.classList.toggle(CLASS, on === true);
            if (host.getAttribute('class') === '') host.removeAttribute('class');
        } catch (error) {
            console.warn(LOG, 'prompts first failed', error);
        }
    }

    apply(api.isOn('promptsFirst'));
    return apply;
}
