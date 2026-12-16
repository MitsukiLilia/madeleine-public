# Madeleine

SillyTavern（酒馆）第三方扩展。名字取自普鲁斯特的玛德琳：咬一口，以前的事就回来了。

酒馆原生欢迎页只按时间列出最近十几条聊天。想找某个角色很早以前的一段聊天，原本要先进这个角色、再开聊天管理才看得到。Madeleine 在欢迎页上加了几个页签，让你**按角色**找到并打开任意一份旧聊天。

- **只读**：不改、不删、不新建聊天文件（「开新聊天」「开始第一次聊天」走酒馆原生的流程）。
- 不发任何模型请求，不访问外网，不依赖酒馆助手（JS-Slash-Runner）。
- 只在浏览器 `localStorage` 里记一个值：上次停在哪个页签（键名 `madeleine:tab`）。
- 另有十三个小开关（见下面「小开关」），它们的状态存在酒馆的扩展设置里（`extension_settings.madeleine`）。

版本：0.8.0

## 安装

酒馆 → 扩展 → 安装扩展，填 `https://github.com/MitsukiLilia/madeleine-public`；或者把整个文件夹放进
`SillyTavern/public/scripts/extensions/third-party/madeleine/`，刷新页面。

装好后关掉当前聊天（或刚打开酒馆、还没进任何聊天时）就能在欢迎页上看到页签。

如果你同时装了别的也会改欢迎页的插件，建议只开一个，免得两边互相挤。欢迎页上的这部分也可以单独关掉（见「小开关」第一项）。

## 页签

欢迎页上多一排：**按角色 ｜ 群聊 (N) ｜ 最近**。会记住你上次停在哪个页签，第一次默认「按角色」。

### 按角色

- 一面角色墙：头像、名字、右上角的数字是这个角色的存档数。
- 只摆**聊过天的**角色，最近聊过的在前面；先摆 9 个，其余的点墙下面的「更多」展开（再点收起）。没聊过的卡不上墙，但在搜索框里搜名字能找到。
- 存档数是在后台一点点数出来的（每次几个角色），角色多的时候数字会陆续出现，不会卡住首屏。
- 点一张卡，弹出这个角色的全部存档：
  - **标题**：默认名字（形如「角色名 - 2026-9-14@15h32m10s」）会去掉重复的角色名、日期变成 `2026-09-14 15:32`；你自己改过名字的存档、`Branch #N` 分支存档，标题加粗、换强调色。
  - **最后一句**：去掉思维链（`<thinking>` 等）、样式、HTML、代码块之后的正文，最多两行。
  - **时间**：7 天内显示「今天 / 昨天 / N 天前」，更早的显示 `MM-DD`，跨年显示 `YYYY-MM-DD`。
  - **楼层数**。
  - 这个角色当前挂着的那份存档有「当前」小标。
  - 存档超过 10 条时，顶上会出现「时间 / 楼层」排序和「藏掉只有开场白的存档」。
  - 右上角「开新聊天」：选中角色后走酒馆原生的新建聊天。
  - 没有存档的角色：显示「开始第一次聊天」，点了会选中这个角色，酒馆会自动建一份带开场白的聊天。
- 手机上存档面板从下面弹出，宽屏上是居中的浮层。安卓侧滑返回只关面板，不会退出酒馆。关掉面板回到角色墙原来的位置。

### 群聊 (N)

样子和规则同「按角色」（只摆聊过的群聊，先摆 9 个，其余点「更多」）。群聊没有自己的头像时用成员头像拼成小格子（最多 4 个）。没有任何群聊时这个页签不显示。

### 最近

就是酒馆原生的「最近聊天」列表，原样保留（置顶、改名、删除、展开都还是原生的）。Madeleine 只负责在别的页签时把它藏起来。

### 搜索

「按角色」「群聊」页顶部有一个搜索框：

- 输入角色名：筛出匹配的角色卡，同时列出成员里有这个角色的群聊。
- 输入的字命中某份存档的标题：在结果最上面直接列出这份存档，点一下就打开。
  只在已经拿到的存档文件名里找（角色墙背景数存档数时就拿到了），不为搜索去读聊天内容。
- 不做全文搜索。

## 小开关

酒馆 → 扩展面板里有一栏 **Madeleine**，里面十三个开关，分五组：存档保护与打开、配置与预设、输入、编辑与跳转、界面与流畅度、世界书。改了立即生效，不用刷新。它们互不相干，哪个出了问题都不影响别的。

### 欢迎页按角色找聊天（默认开）

就是上面说的页签、角色墙和存档面板。它和你用的主题的欢迎页样式不搭时，可以关掉：欢迎页立刻回到酒馆原来的样子，Madeleine 不再往欢迎页上放任何东西，也不再在后台数各个角色有多少份存档。再打开就马上回来。关着的时候其余开关照常工作。

### 切换连接配置时不换预设（默认关）

酒馆的连接配置默认把「当时用的预设」也一起记下来，所以换配置时预设会跟着被换掉。打开这个开关后，现有的连接配置都改成不带预设（和你在配置的编辑窗口里取消勾选「预设」是同一回事），之后新建、更新的配置也一样。换配置时只换接口和模型，预设留在原地。

注意：别的扩展如果在自己的设置里选了「用某个连接配置发请求」，开着这个开关时，它们的请求也不再带上那份配置原来记着的预设参数（温度、采样参数等），改按接口的默认值发。选「跟随当前连接」的不受影响。

关掉开关会恢复：原来带着哪个预设就写回哪个。如果那个预设后来被删了或改了名，就只把勾选恢复，不写回名字。原本就是你自己取消勾选的配置，开和关都不会动它。

### 预设未变时不弹重载提示（默认开）

当前预设带着启用的正则时，每切一次连接配置，酒馆都会弹一条「重新加载聊天以使正则生效」，哪怕预设根本没变；这条提示整条可点，点到就会重载聊天。打开后，预设没变时这条提示会被收掉。预设真的换了（包括你自己在预设面板里重选、导入覆盖）时照常提示。只收这一条，别的提示不碰。

### 防止聊天被开场白覆盖（默认开）

酒馆重新读取当前聊天时，如果那一下正好读取失败（网络抖了一下、手机刚从后台回来），屏幕上会只剩开场白，并且酒馆会立刻把这份「只有开场白」的内容存回去，原来的聊天就被盖掉了。

打开后：

- 读取失败会自动再试两次（隔约 0.8 秒和 1.5 秒）。试成功的话你不会察觉。
- 三次都失败，就暂停这份聊天的保存，并弹一条不会自动消失的提示，告诉你原记录还在。输入框会暂时锁住。
- 提示上有两个按钮：「重新读取聊天」会原地再读一次，读出来就一切恢复；「刷新页面」也能回来。
- 暂停只针对出事的那一份聊天，别的聊天照常保存。

保存被暂停期间，酒馆自己那条「聊天无法保存」会被收起，免得和上面的提示读着打架；重新生成、继续这类操作也不会发出去，避免白花一次生成。

单人聊天和群聊都管。群聊里拦截期间，自动轮流发言、点成员让某人发言也不会发出去。新建的群聊、还没聊过的群不受影响。

这项功能在酒馆的网络请求外面加了一层很薄的检查，只看聊天的读取和保存这几个接口（单人和群聊各一对），别的请求原样放行。服务器本身读不出文件、却仍然回「读取成功」的情况（很少见）它拦不到。

### 直接打开点选的聊天存档（默认开）

在欢迎页点「最近聊天」里的一条，或者在「按角色」页里点一份存档时，酒馆原本要读两遍：先把这个角色上次的聊天整份读出来画一遍，再换到你点的那份。聊天长的时候等于白等一轮。打开后直接读你点的那份。

- 打开之后的结果和原来一样：下次点这个角色的头像，进的就是这份聊天。
- 点下后条目会显示「正在打开…」，开完之前再点别的不会生效，免得开串。
- 你点的那份如果已经被改名或删除，会提示「没有找到这份聊天，可能已改名或删除」并留在原处，不会照着旧名字新建一份空聊天。
- 酒馆正在生成或保存时不会硬切，会提示你稍后再点。
- 群聊保持酒馆原来的打开方式。

### 不自动弹出手机软键盘（默认开，仅手机）

酒馆在进入聊天、打开「管理聊天文件」时会自己把光标放进输入框，手机上键盘就跟着弹出来挡住半屏。打开后，只有你的手指点了输入框才弹键盘。

- 正在输入框里打字时不受影响；打着字点发送、重新生成、继续，光标仍然留在输入框里，不用每发一条再点一次。
- 在输入框里用 `/chat-jump`（或 `/chat-scrollto`、`/floor-teleport`）跳转楼层时，发送后会收起键盘，让你直接看到跳到的那一楼。
- 点编辑某一楼时编辑框照常拿到光标。
- 外接键盘（Tab 切入、快捷键）不受影响。

### 编辑楼层时画面不乱跳（默认开，仅手机）

手机上编辑中间某一楼时，键盘一弹出来画面常被带到别处；保存或取消后又可能跳走。打开后，进入编辑的那一两秒、以及保存或取消的那一下，会把正在改的这一楼稳在原来的位置。你自己用手滑动时它立刻放手，不跟你抢。它不管长文本里光标在不在可见范围内。

### 跳转楼层后停在目标楼（默认开）

在输入框里打 `/chat-jump 楼层号`（或 `/chat-scrollto`、`/floor-teleport`）跳转时，酒馆是平滑滑过去的，偶尔会滑到半路就停下。打开后，等画面停下来检查一次，没到就直接补到目标楼。跳转期间你自己滑动了就不补。只认这种手打的「命令加一个数字」，手机和电脑都生效。

### 长聊天与切换美化提速（默认开）

聊天很长时，切换美化主题、改字号都会卡一下，因为浏览器要把每一楼的样子重新算一遍，哪怕它离屏幕很远。打开后，离屏幕远的楼层先「休息」：楼层还在原处、高度照旧占着，只是暂时不画里面的内容；你滑到它附近之前，它会提前恢复，所以平时看不出区别。

- **只影响画面。** 发给模型的内容、聊天存档、酒馆内存里的消息一个字都不变；楼层节点也都还在。
- 第一楼（开场白）、最后三楼、正在编辑的楼、删除模式里选中的楼、里面有固定在屏幕上的元素或正在播放的音视频的楼，永远不休息。
- 切换主题、改字号、窗口变宽变窄之后，休息中的楼层记着的高度就不准了。它们醒来的那一刻会把画面补回原位，你正在看的内容不会被顶走，再次休息时记下新的高度。还没滑到过的区域在那之前总高度是不准的，所以滚动条的长短和位置会随着你滑动慢慢修正。
- 浏览器的页面内查找仍然搜得到休息中楼层里的字。
- 已知的限制：别的工具如果用「看得见的文字」那种方式（`innerText`）去读休息中楼层的正文，会读到空的；用节点文字（`textContent`）或直接读酒馆的聊天数据不受影响。遇到别的工具读不到远处楼层的文字时，请关掉这一项。
- 已知的限制：如果主题用 CSS 计数器给楼层编号，并且计数是加在楼层**里面**的元素上（而不是楼层本身），休息中的楼层不参与计数，编号会偏；这种主题请关掉这一项。开场白以外的楼层里如果有靠伪元素做的全屏固定层，也认不出来。
- 手机和电脑都生效。关掉开关后所有楼层立刻恢复原样。

### 预设提示词列表排在前面（默认关）

对话补全的预设面板里，提示词列表原本排在一长串采样参数后面，手机上要滑一大段才看得到。打开后顺序变成：预设选择那一排 → 流式传输那一行 → 「采样参数与其他设置」折叠条 → 提示词列表。上下文长度、回复长度、温度、Logit 偏置等其余设置都收在折叠条里，默认收起，点一下展开，展开后按原生的先后排在提示词列表上方。每次打开酒馆默认收起。

- 不挪动任何原生设置，只多一条折叠条；关掉立刻回到原样。
- 只在主 API 是对话补全时生效，别的 API 类型的面板不受影响。
- 用键盘 Tab 键在面板里移动时，焦点走的仍是原来的顺序，和看到的顺序不一致。

### 全局世界书看得见、不误触（默认开）

世界书抽屉最上面「对所有聊天生效的世界书」，手机上原本是一个很小的多选框：选中的只是变个颜色，滑着找的时候手指一碰就会开上一本。打开这个开关后（手机和电脑都换）：

- 原来的小框换成一行**已开启**的标签，每本一个，不用点开就看得到开着哪几本。书名太长时末尾用省略号。
- 每个标签右边有一个 **×**，点它关掉那一本。× 和名字之间留了空，点名字不会有任何反应。
- 一本都没开时这一行写「没有开启全局世界书」，点这一行任意处都能展开列表。
- 要开新的，点行末的 **更改**：在原处展开全部世界书的列表，每行一个勾选框，整行都能点。展开那一刻已开的排在最上面，其余按酒馆原来的顺序；勾选的时候那一行原地变勾，不会跳动，下次展开才重新排。列表上方有搜索框（不会自动弹出键盘）。勾完列表不会自己收起，点「收起」或者关上世界书抽屉才收。列表很长时它自己在一块限高的区域里滚动，不把抽屉撑长。
- 顶栏的世界书图标右上角有一个小数字：现在开着几本**全局**世界书（角色卡和聊天绑定的书不算），没开时不显示。不用打开抽屉也知道有没有开着书。
- 不改酒馆保存的方式：× 和勾选都是替你改原来那个多选框，再由酒馆自己保存，存下来的和你直接在原框里点是一样的。用 `/world` 命令开关、给世界书改名、删除、导入时，标签和小数字会跟着变。
- 电脑端原来的 select2 标签上「点书名直接打开那本书编辑」的快捷方式，在这里没有；要编辑请用下面「选择以编辑」那一栏。
- 关掉开关：原来的多选框（电脑端是 select2）立刻回来，选择不变。

### 世界书条目点开更快（默认开）

酒馆展开、收起世界书条目时有一段约 0.4 秒的滑动动画，手机上这段动画常常一卡一卡的。打开后点展开箭头立刻展开（带一个不到 0.1 秒的淡入），收起也是立刻收起。

- 别的都和原来一样：编辑区仍是点开时才创建，收起约一秒后回收；标题行上的开关、下拉、复制、删除、拖动排序，以及「全部展开／全部收起」都照常。
- 系统设置了「减少动态效果」时连淡入也没有。

### 世界书查找替换（默认开）

世界书编辑器的条目列表上方多一条「本书查找与替换」，平时收成一行，点一下展开。

- **改的是整本书**：包括没翻到的其他页，也包括被上方搜索框过滤掉、此刻看不到的条目。
- **默认只改正文**。条目名称、关键词（主、次）要自己勾选才会改。
- 先点「查找」看命中了几个条目、几处，并列出前几处的上下文；确认无误再点「整本替换」，还会再弹一次确认。
- 查找词和替换词都按字面量处理，不认正则，也不认 `$1` 这类写法；可以勾「区分大小写」。「替换为」留空就是删除匹配的内容；关键词被删空的那一个会直接去掉。
- **替换后可以撤销一次**：栏里会出现「撤销本次替换」，把这些条目里被这次替换改过的内容恢复到替换前（这期间你对同一处内容手动做的修改也会一并还原）。只留最近一次；换一本书、世界书改名或删除、刷新页面之后就不能撤销了。不会另存副本。
- 替换和撤销之后，编辑器会重新读一遍这本书：页码、展开着的条目、搜索框里的字都会放回原样。

## 主题口子

给主题作者：Madeleine 的样子全部由 `--madeleine-*` CSS 变量和固定的类名决定，主题只写 CSS 就能装修。

### 默认样式（v0.7 起变了）

没有被主题装扮过的时候，Madeleine **不带自己的颜色，跟着酒馆主题走**：

- 页签：透明底、没有胶囊，三个词等分一整行；选中的那个字下面一条细线，没选中的淡一点。字体、字色继承欢迎页，字号跟酒馆的 `--mainFontSize`。
- 角色墙：没有底板和内边距；角色卡只有图，名字是图下面的字；存档数角标自带半透明深底浅字。
- 搜索框的样子等于当前主题下酒馆原生输入框（`.text_pole`），「更多」、排序、开新聊天这些按钮等于原生按钮（`.menu_button`）。
- 存档面板：底色、字色、边框取 `--SmartThemeBlurTintColor`、`--SmartThemeBodyColor`、`--SmartThemeBorderColor`；存档条没有底和框，条与条之间一条细线；次要文字是字色的 85%。

也就是说：你的主题只要把酒馆自己的欢迎页、按钮、输入框、面板配好了，Madeleine 就跟着好看，不用专门为它写东西。反过来，如果主题没给欢迎页配字色（官方的欢迎语在那套主题下本来就读不清），页签和角色名也会一样读不清，这要在主题里补。

### 想自己装扮：变量还是那些，改了就算数

下面这张变量表一个没少、名字没变。它们现在是「经典样式」（v0.6 及以前那套自带浅纸色底板的样子）的参数，分三块：

| 块 | 哪些变量 |
| --- | --- |
| 页签 | `--madeleine-tabs-bg`、`--madeleine-tab-text`、`--madeleine-tab-active-bg`、`--madeleine-tab-active-text` |
| 角色墙（含群聊墙、搜索结果） | `--madeleine-surface-*`、`--madeleine-card-bg`／`-text`／`-border`／`-radius`／`-media-bg`、`--madeleine-name-bg`／`-text`、`--madeleine-search-*`、`--madeleine-badge-*`，以及它借用的 `--madeleine-row-bg`／`-text`、`--madeleine-tabs-bg` |
| 存档面板 | `--madeleine-panel-bg`／`-text`／`-radius`、`--madeleine-row-*`，以及它借用的四个页签变量、`--madeleine-accent-text` |

规则只有一条：**某一块里的变量，只要有一个被你的主题改成了别的值，这一块就整块用经典样式，并且用你给的值**（没改的那些用表里的经典默认值）。一个都没改的块用上面说的跟主题走的样子。`--madeleine-accent` 三块都认。所以：

- 以前装扮过 Madeleine 的主题不用动，看到的和以前一样。
- 只想换页签、不管墙：只改页签那几个变量就行，墙仍然跟主题走。
- 这些变量照旧在 `:root` 或 `body` 上赋值（不需要 `!important`）。写在更里面的选择器上（比如只写在 `.madeleine-tabs` 上）时，判断是按每个元素的父级来的，可能出现外层是新样子、里层是经典样式的混搭，不建议。
- 不影响块的判断、两种样子下都起作用的变量：`--madeleine-font`、`--madeleine-font-size`、`--madeleine-name-font`、`--madeleine-card-aspect`、`--madeleine-card-media`、`--madeleine-card-min`／`-mid`／`-wide`、`--madeleine-card-shadow`、`--madeleine-backdrop`。（其中字号基准和阴影只在经典样式里用得到。）
- 只想在跟主题走的样子上微调（不想要经典样式的底板）：不要碰上面那些变量，直接写选择器，比如 `.madeleine-root .madeleine-card-name { font-weight: 700; }`。类名见下面「DOM 结构」。
- 如果你的主题以前**没改变量、只写了选择器**，那么它现在叠在跟主题走的样子上，看起来可能和以前不一样；把任意一个该块的变量设成你想要的颜色，就回到经典样式了。
- 这套判断用的是 CSS 的样式查询（`@container style()`），需要 Chrome 111 或 Safari 18 以上。更旧的浏览器和目前的 Firefox 里一律显示经典样式。

`--madeleine-native-*` 是插件自己量出来写在节点上的内部变量（原生按钮和输入框的颜色、边框、圆角），不是接口，名字以后可能变，主题不要依赖。

页签按钮里现在有两个 span：`.madeleine-tab-plain`（整段文字，经典样式显示它）和 `.madeleine-tab-split`（跟主题走的样子显示它；它的字写在 `data-label` 属性里由样式画出来，数字在里面的 `.madeleine-tab-count` 的 `data-count` 上），由样式决定显示哪一个。按钮的 `textContent` 和以前一样只有一份。

### 变量表

| 变量 | 管什么 | 经典样式的默认值 |
| --- | --- | --- |
| `--madeleine-font` | 插件整体字体 | `inherit` |
| `--madeleine-font-size` | 插件整体字号基准 | `1rem` |
| `--madeleine-accent` | 强调色：按钮、「开始第一次聊天」、焦点框 | `#9a4a2a` |
| `--madeleine-accent-text` | 强调色上的字 | `#ffffff` |
| `--madeleine-tabs-bg` | 页签条底色（也用于排序切换、关闭按钮底） | `#efe6d8` |
| `--madeleine-tab-text` | 未选中页签字色 | `#3d3128` |
| `--madeleine-tab-active-bg` | 选中页签底色 | `#9a4a2a` |
| `--madeleine-tab-active-text` | 选中页签字色 | `#ffffff` |
| `--madeleine-search-bg` | 搜索框底色 | `#fffdf8` |
| `--madeleine-search-text` | 搜索框字色 | `#2b221c` |
| `--madeleine-search-placeholder` | 搜索框占位字色、放大镜 | `#7a6a5c` |
| `--madeleine-search-border` | 搜索框描边 | `#d9cbb6` |
| `--madeleine-surface-bg` | 页签下面那块内容区的底板 | `#f8f2e8` |
| `--madeleine-surface-text` | 底板上的字（小标题、空状态） | `#3d3128` |
| `--madeleine-card-bg` | 卡片底色 | `#fffdf8` |
| `--madeleine-card-text` | 卡片字色 | `#2b221c` |
| `--madeleine-card-border` | 卡片描边 | `#e0d3bf` |
| `--madeleine-card-radius` | 卡片圆角（存档条圆角是它的 0.8 倍） | `12px` |
| `--madeleine-card-shadow` | 卡片阴影 | 一层很淡的阴影 |
| `--madeleine-card-aspect` | 头像区宽高比 | `3 / 4` |
| `--madeleine-card-media-bg` | 头像区底色（图片没出来时看到的） | `#eadfce` |
| `--madeleine-card-media` | **卡面图**：填 `url(...)` 就盖在头像位置上 | `none` |
| `--madeleine-card-min` | 窄容器里一张卡的最小宽度（决定一行几张） | `104px` |
| `--madeleine-card-min-mid` | 中等容器（640–1099px）里的最小卡宽 | `112px` |
| `--madeleine-card-min-wide` | 宽容器（≥ 1100px）里的最小卡宽 | `172px` |
| `--madeleine-badge-bg` | 存档数角标底色 | `#2b221c` |
| `--madeleine-badge-text` | 存档数角标字色 | `#fffdf8` |
| `--madeleine-name-bg` | 名牌底色 | `#fffdf8` |
| `--madeleine-name-text` | 名牌字色 | `#2b221c` |
| `--madeleine-name-font` | 名牌字体 | `inherit` |
| `--madeleine-panel-bg` | 存档面板底色 | `#fbf6ee` |
| `--madeleine-panel-text` | 存档面板字色 | `#2b221c` |
| `--madeleine-panel-radius` | 存档面板圆角 | `16px` |
| `--madeleine-backdrop` | 面板后面的遮罩 | 半透明深色 |
| `--madeleine-row-bg` | 存档条底色 | `#fffdf8` |
| `--madeleine-row-text` | 存档条主字色（最后一句） | `#2b221c` |
| `--madeleine-row-muted` | 存档条次要字色（时间、楼层、默认标题） | `#6b5a4b` |
| `--madeleine-row-border` | 存档条描边 | `#e6dac8` |
| `--madeleine-row-accent` | 存档条强调色（改过名/分支的标题、「当前」小标） | `#9a4a2a` |

角色墙的列数按 Madeleine 内容区自己的宽度（容器查询）决定，不看屏幕宽度：内容区窄于 640px（手机）时固定 3 列，更宽时按最小卡宽自动排，电脑竖屏铺满时 5～7 列。

### DOM 结构

以下结构和类名在 0.x 的小版本内不改。所有类名都以 `madeleine-` 开头。

**欢迎页上**（插在原生 `.welcomeRecent` 前面）：

```
.welcomePanel.madeleine-hide-recent        ← 不在「最近」页签时加这个类（原生列表和「最近的聊天」几个字靠它藏起来）
  .madeleine-root[data-tab="chars|groups|recent"]
    .madeleine-tabs[role=tablist]
      button.madeleine-tab[data-tab][aria-selected]      ← 选中的还有 .is-active
        span.madeleine-tab-plain                         ← 整段文字（经典样式显示）
        span.madeleine-tab-split[data-label]             ← 同样的文字（跟主题走的样子显示），数字在里面的 span.madeleine-tab-count[data-count]
    .madeleine-view                                      ← 内容区底板，也是容器查询的容器（名字 madeleine）
      label.madeleine-search
        .madeleine-icon
        input.madeleine-search-input
      .madeleine-results[data-tab]
        .madeleine-section-title                         ← 搜索时的「存档标题 / 角色 / 相关群聊」小标题
        .madeleine-hits                                  ← 搜索命中的存档
          .madeleine-hit[data-file][data-kind][data-is-group][data-avatar | data-group-id]
            .madeleine-hit-media > img
            .madeleine-hit-text > .madeleine-hit-title + .madeleine-hit-owner
            .madeleine-hit-status                        ← 「正在打开…」
        .madeleine-wall                                  ← 角色墙（CSS Grid）
          .madeleine-card[data-avatar][data-index][data-chat-count][data-is-group]
            .madeleine-card-media[data-initial]          ← 头像外包的容器；::before 是图片没出来时的首字，::after 是卡面图
              img.madeleine-card-avatar                  ← 单人卡、有自己头像的群聊
              .madeleine-collage[data-count] > img.madeleine-collage-img   ← 没有头像的群聊：成员拼图
            .madeleine-card-badge                        ← 存档数（还没数出来时为空、不显示）
            .madeleine-card-name                         ← 名牌
        button.madeleine-more[data-kind][aria-expanded]  ← 「更多（还有 N 个）」/「收起」，超过 9 个才有
        .madeleine-empty                                 ← 空状态
```

卡片上的 `data-*`：

- `data-avatar`：角色的头像文件名（唯一主键；群聊卡为空）
- `data-group-id`：群聊 id（只有群聊卡有）
- `data-char-id`：角色在酒馆角色列表里的序号（只有单人卡有）
- `data-index`：这张卡在当前这面墙里的位置，从 0 开始（可以拿来做奇偶格、按格子换图）
- `data-chat-count`：存档数；还没数出来时是空字符串
- `data-is-group`：`"true"` / `"false"`

**存档面板**（挂在 `<body>` 下）：

```
.madeleine-overlay                                       ← 打开后加 .is-open
  .madeleine-backdrop
  section.madeleine-sheet[role=dialog][data-is-group][data-avatar | data-group-id]
    header.madeleine-sheet-head
      .madeleine-sheet-media[data-initial] > img | .madeleine-collage
      .madeleine-sheet-heading > .madeleine-sheet-name + .madeleine-sheet-sub
      button.madeleine-sheet-new                         ← 开新聊天（没有存档时隐藏）
      button.madeleine-sheet-close
    .madeleine-sheet-tools                               ← 存档超过 10 条才显示
      .madeleine-seg > button.madeleine-seg-btn[data-value="time|items"][aria-pressed]
      button.madeleine-toggle[aria-pressed]              ← 藏掉只有开场白的存档
    .madeleine-sheet-body
      ul.madeleine-chat-list
        li.madeleine-chat[data-file][data-kind][data-current][data-items]   ← 正在打开时加 .is-opening
          .madeleine-chat-head
            .madeleine-chat-title
            .madeleine-chat-current                      ← 「当前」（只有当前存档有）
          p.madeleine-chat-preview[data-empty]
          .madeleine-chat-meta
            .madeleine-chat-time
            .madeleine-chat-items
            .madeleine-chat-status                       ← 「正在打开…」
      .madeleine-empty > p + button.madeleine-first-chat ← 没有存档时
      .madeleine-loading
```

存档条上的 `data-*`：

- `data-file`：存档文件名（不带 `.jsonl`）
- `data-kind`：`default`（酒馆自动起的名字）/ `renamed`（改过名）/ `branch`（分支）
- `data-current`：`"true"` / `"false"`
- `data-items`：楼层数

### 一个例子

把角色卡做成礼盒里的格子、名牌做成小标签：

```css
:root {
    --madeleine-card-bg: #3b2418;
    --madeleine-card-border: #6b4630;
    --madeleine-card-radius: 6px;
    --madeleine-card-aspect: 1 / 1;
    --madeleine-card-media: url('/user/images/my-theme/box-cell.png');
    --madeleine-name-bg: #f4e3c3;
    --madeleine-name-text: #3b2418;
    --madeleine-name-font: 'Some Serif', serif;
}
.madeleine-card[data-index$="1"] .madeleine-card-media,
.madeleine-card[data-index$="3"] .madeleine-card-media { --madeleine-card-media: url('/user/images/my-theme/box-cell-2.png'); }
.madeleine-card-name { border-radius: 0 0 6px 6px; }
```

## 兼容性

在 SillyTavern 1.19.0 上开发和测试。打开群聊和开新聊天用到了酒馆模块里导出的 `openGroupById`、`doNewChat`（`getContext()` 上没有）；如果以后的酒馆不再导出它们，打开群聊会提示失败、「开新聊天」会退化成「进入这个角色的当前聊天」，单人存档的打开不受影响。

## 署名

mitsuki / klaude

## 许可

[PolyForm Noncommercial 1.0.0](LICENSE)。可以自用、修改、分享，不可商用。

作者：mitsuki & klaude
