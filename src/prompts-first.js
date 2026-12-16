// Madeleine · 第十一项：预设提示词列表排在前面。
// 开关开时给对话补全预设面板的容器加一个类名，关时摘掉；排序由 style.css 里挂在这个类名下的规则完成（order），不搬官方节点。
// v0.7.2：提示词列表上方多一条自己的折叠条，采样参数、偏置预设等其余设置默认收起，点一下展开。
// 折叠条是唯一插进去的节点；收起时只是给容器再加一个类名，由 CSS 把其余块藏起来，官方节点一个都不动。

const HOST_ID = 'ai_response_configuration';
const SETTINGS_ID = 'openai_settings';
const CLASS = 'madeleine-prompts-first';
const FOLDED = 'madeleine-pf-folded';
const BAR_CLASS = 'madeleine-pf-fold';

/**
 * @param {object} api settings.js 交过来的小接口
 * @returns {(on: boolean) => void}
 */
export function initPromptsFirst(api) {
    const { LOG } = api;

    // 每次打开酒馆默认收起；本次会话里点开了就保持点开
    let folded = true;

    function setFolded(host, bar) {
        host.classList.toggle(FOLDED, folded);
        bar.setAttribute('aria-expanded', String(!folded));
        const icon = bar.querySelector('.inline-drawer-icon');
        if (icon) {
            icon.classList.toggle('down', folded);
            icon.classList.toggle('fa-circle-chevron-down', folded);
            icon.classList.toggle('up', !folded);
            icon.classList.toggle('fa-circle-chevron-up', !folded);
        }
    }

    function makeBar(host) {
        // 不用官方的 inline-drawer-toggle 类名，免得官方的抽屉点击逻辑也来处理它
        const bar = document.createElement('div');
        bar.className = `${BAR_CLASS} inline-drawer-header`;
        bar.setAttribute('role', 'button');
        bar.tabIndex = 0;
        const title = document.createElement('b');
        title.textContent = '采样参数与其他设置';
        const icon = document.createElement('div');
        icon.className = 'fa-solid inline-drawer-icon';
        bar.append(title, icon);
        const toggle = () => {
            folded = !folded;
            setFolded(host, bar);
        };
        bar.addEventListener('click', toggle);
        bar.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                toggle();
            }
        });
        return bar;
    }

    function apply(on) {
        try {
            const host = document.getElementById(HOST_ID);
            if (!host) return;
            const settings = document.getElementById(SETTINGS_ID);
            let bar = settings?.querySelector(`:scope > .${BAR_CLASS}`) ?? null;
            if (on === true) {
                host.classList.add(CLASS);
                if (settings && !bar) {
                    bar = makeBar(host);
                    settings.prepend(bar);
                }
                if (bar) setFolded(host, bar);
            } else {
                host.classList.remove(CLASS, FOLDED);
                bar?.remove();
            }
            if (host.getAttribute('class') === '') host.removeAttribute('class');
        } catch (error) {
            console.warn(LOG, 'prompts first failed', error);
        }
    }

    apply(api.isOn('promptsFirst'));
    return apply;
}
