# 界面设计系统

本规范适用于浅色 Web 界面，整体参考 Codex：黑白灰为主，层次靠留白、细分隔线和字重，不靠彩色和卡片阴影。按变量的语义角色选用颜色、字号和间距，同一角色的取值统一维护。文末的 CSS 变量与 [设计变量](../clients/web/src/design-tokens.css) 一致。

## 颜色

| 用途 | 变量 | 用法 |
| --- | --- | --- |
| 页面与层次 | `--color-canvas`、`--color-sidebar`、`--color-panel`、`--color-subtle`、`--color-hover` | 分别用于页面、侧栏、面板、次级区域（如用户消息气泡）和悬停行的底色 |
| 文字 | `--color-ink`、`--color-muted` | 分别用于主要内容和辅助说明 |
| 操作与选择 | `--color-accent`、`--color-accent-hover`、`--color-on-accent`、`--color-accent-soft`、`--color-selected`、`--color-link` | 主按钮用黑色底（`--color-accent`）与反白文字，每个区域最多一个。选中项用 `--color-selected` 底色和字重区分。彩色只留给链接（`--color-link`，保留下划线线索）和键盘焦点 |
| 边界与焦点 | `--color-border`、`--color-border-strong`、`--color-control-border`、`--color-focus` | 细线分隔列表和区域，按钮和输入区外框用 `--color-border-strong`，输入框使用更深的边界，键盘焦点使用独立且可见的蓝色轮廓。为读屏而移到区域或标题上的焦点不画轮廓 |
| 错误与禁用 | `--color-error`、`--color-error-soft`、`--color-disabled`、`--color-disabled-ink` | 错误色与浅底搭配，并提供纠正说明。禁用控件使用专用底色和文字色，必要时说明原因或下一步 |
| 位置与封面 | `--color-marker`、`--color-cover`、`--color-cover-ink`、`--color-cover-detail` | 位置标记用于当前项或阅读位置。封面使用专用的背景、文字和装饰色 |
| 遮罩 | `--color-backdrop` | 对话框背后的遮罩 |

正文和辅助文字在各自底色上的对比度目标至少为 4.5∶1，输入框边界和焦点轮廓与相邻背景至少为 3∶1。改变底色时一起检查其上的文字、链接和焦点。浏览器强制颜色模式下仍应能通过轮廓和文字读出状态。

## 字体与尺度

| 角色 | 变量 | 用法 |
| --- | --- | --- |
| 品牌与封面 | `--font-brand`、`--font-display`、`--text-display` | 品牌字标和封面标题均复用界面无衬线字体，封面标题随视口缩放 |
| 页面与章节 | `--text-hero`、`--text-title`、`--text-section` | 空对话的开场标题、页面标题和章节标题依次变小，HTML 标题层级按内容结构排列 |
| 正文与控件 | `--font-ui`、`--text-body`、`--text-small` | 对话正文和列表标题用 `--text-body`，侧栏、按钮、菜单和说明用 `--text-small` |
| 辅助信息与标识 | `--text-caption`、`--font-mono` | 说明文字用 `--text-caption`，代码和技术标识用等宽字体。需要对齐或频繁更新的数字使用 `tabular-nums` |

正文、标题和品牌共用一个无衬线字体栈，字体不可用时按声明顺序回退。标题层级通过字号、字重和间距体现。行高使用无单位数值，正文可取 1.5 至 1.6。用 `rem` 让字号随浏览器的字号设置缩放。窄屏允许长标题、引文和连续的技术标识换行，保留全文。

## 间距与形状

间距以 `0.25rem` 为基本单位。图标与标签之间通常取 `--space-2`，组件内边距取 `--space-3` 到 `--space-6`，段落组之间取 `--section-gap`。连续阅读区的最大宽度由 `--reading-width` 控制，窄屏保留两侧留白。

按钮和输入框默认使用 `--control-height`（2.75rem）。设置表单等密集界面在宽屏、精细指针操作时可使用 `--control-height-compact`（2.25rem），侧栏导航和对话列表的行在精细指针下可使用 `--control-height-dense`（2rem），窄屏和以触控为主的设备使用默认尺寸。侧栏展开时宽 `--sidebar-width`，收起后的图标栏宽 `--sidebar-rail-width`。输入框、下拉框和多行文本框共用一套基础样式，表单只调整布局和尺寸。触控输入文字至少为 1rem。短数字字段按最大位数和步进控件所需空间定宽，按钮按文字与内边距定宽。

控件圆角取 `--radius-control`。卡片和弹出菜单的圆角取 `--radius-card`，外层面板取 `--radius-panel`，对话输入区取 `--radius-composer`，标签和学习目标选择用 `--radius-pill`。列表不用卡片，逐行用 `--color-border` 细线分开。只有浮在内容之上的输入区、弹出菜单和对话框使用 `--shadow-raised`。层叠顺序只用 `--layer-*` 中的几级。

## 动效

悬停、选中等状态变化使用 `--duration-fast` 和 `--ease-standard` 过渡颜色、边框和阴影，不过渡尺寸和位置。系统要求减少动态效果时 `--duration-fast` 为 0，持续动画（如回复准备中的提示点）停止。悬停反馈只在支持悬停的设备上生效，避免触控设备把最后一次点按的位置留在悬停状态。

## 组件与状态

| 组件 | 使用约定 |
| --- | --- |
| 按钮与链接 | 用按钮执行操作，用链接前往目的地。使用原生元素并提供可访问名称，纯图标按钮也需有能描述动作的名称。键盘操作可达且焦点可见。 |
| 表单 | 每个字段保留可见标签。字段错误通过 `aria-describedby` 关联到对应字段，并用 `aria-invalid` 标明无效状态。提交中显示当前动作，可恢复的提交失败提供重试。 |
| 侧栏 | 品牌旁是「收起侧栏」按钮（`aria-expanded`）。下面依次是「新对话」「搜索对话」「今天」「资料库」，再下面是最近的对话：置顶的对话在最上面的「置顶」里，有对话归入学习目标时其余按目标分组，分组标题是可收起的按钮（`aria-expanded`），再其余放在「其他对话」；归档的对话不在侧栏，全都归档时给出去资料库的链接。对话行右侧用灰色写最近使用的时间，如「3小时前」；有新回复时换成黑色圆点，正在回复时换成转动的圆环（减少动态效果时不转），两者都带读屏文字「有新回复」「正在回复」。精细指针悬停或聚焦时这个位置换成「⋯」；触控设备不写时间，标记放在「⋯」旁边。行的「⋯」里依次是置顶（或取消置顶）、重命名、标为未读（或已读）、归档和删除；置顶后焦点跟着这一行到新位置，归档后焦点移到列表标题。底部是账号菜单，里面放账号设置、管理员的运行设置和退出。宽屏上收起后只留一列图标：图标按钮的可访问名称和悬停提示仍是原来的文字，对话列表隐藏，账号菜单向右展开，这台设备会记住这个选择。窄屏不使用图标栏。 |
| 命令菜单 | 点「搜索对话」或按 ⌘K 打开，参照 Codex：顶部是搜索框，下面是「操作」和「最近的对话」。输入后按标题筛选对话，按名称筛选操作和页面，最后一项「在对话内容中搜索」把同样的词交给搜索页。结果都是普通链接和按钮；方向键在搜索框和结果之间移动焦点，搜索框里按 Enter 打开第一项，第一项在搜索框有焦点时带悬停底色。Escape 或点遮罩关闭菜单（搜索框里有字时，Chrome 先清空搜索框）；关闭后焦点回到打开前的位置，打开页面时焦点移到页面。 |
| 键盘快捷键 | ⌘K 打开或关闭命令菜单，⌘⇧O 新建对话，⌘B 收起或展开侧栏，其他系统用 Ctrl 代替 ⌘。浏览器占用的组合（如 ⌘N）不用。快捷键在输入框里也有效，其他对话框打开时不生效。对应的按钮用 `aria-keyshortcuts` 声明。侧栏在悬停或键盘聚焦时写出快捷键，命令菜单一直写出，触控设备都不写。 |
| 行操作 | 一行对象的操作收在行尾的「⋯」按钮里，按钮名称写成「某某 的操作」，用 `aria-expanded` 和 `aria-controls` 关联展开的操作列表。列表里是普通按钮和链接，按 Tab 依次到达；Escape 或点在列表外面收起，Escape 把焦点还给「⋯」。删除这类不能撤回的操作用错误色，并先弹出确认框：标题写明动作和对象，确认按钮重复动作。 |
| 资料库 | 左侧是对象类型和数量，窄屏变成可横向滚动的一行标签；右侧是该类型的列表，每行一个标题、一行灰色说明和「⋯」。搜索框按字面过滤当前栏目，「全部」跨类型搜索。空状态说明这里放什么，并给出一个下一步。 |
| 导航 | 当前页面链接同时具有可见选中样式和 `aria-current="page"`。窄屏导航的展开按钮是带可访问名称的图标按钮，使用 `aria-expanded`，高度至少为 `--control-height`。展开的导航覆盖整页而不推开内容。焦点在展开区域内时可用 Escape 收起，并将焦点还给按钮。对话列表的行操作在精细指针下悬停或聚焦时出现，触控设备上始终显示。 |
| 消息与引用 | 用户消息是靠右的灰色气泡。Agent 回复不加底色，也不写名字，读屏仍能听到发言者。回复完成后，下方有「复制回复」图标按钮，讲解材料的回复在按钮旁注明来源（在线解释、课程导读或原文摘录）；精细指针下只有最新一条回复始终显示按钮，较早的在悬停或聚焦时显示。消息按阅读顺序排列。针对某条消息的操作（如记住这条消息）放在消息下方，不放进气泡。对话标题旁是学习目标标签，归档的对话还有灰色的「已归档」标签。标题栏右侧的「⋯」（这个对话的操作）可以置顶、重命名、归档（或取消归档）和删除这个对话。引文与来源相邻呈现，窄屏可读到全文。 |
| 输入区 | 一个圆角整体：左下是「+」（附加原文），旁边写回复模式（在线模型或本地引导），等待时换成正在等的事；右下是黑色圆形发送按钮，生成中换成同样形状的「停止回复」。输入区提供可访问名称，随内容增高并有上限；输入区整体显示焦点，文本框不再画第二层轮廓。「Enter 发送，Shift + Enter 换行」只作为文本框的描述提供给读屏，并且只在可能使用实体键盘的设备上提供。空对话把标题和说明放在中间，下面是输入区，再下面是建议（如「聊聊《…》」）和记忆设置。用鼠标或键盘新建的对话直接把焦点放进输入区，触控设备不弹出键盘。 |
| 加载、空状态与错误 | 在受影响的区域说明正在执行的动作、结果或可用的下一步。异步状态与错误应能被辅助技术感知，可恢复的错误在原位置提供重试。 |

## 用词

面向读者的操作说明直接用「你」，泛指使用产品的人时用「用户」。消息交流称为「对话」，保存的消息称为「对话记录」。界面用「登录状态」说明登录是否有效，技术文档用「登录会话」指维持用户身份的服务端记录。

可恢复的任务称为「活动」，包含题面、当前状态和已领提示。做题或动手的过程称为「练习」。主动复习到期时显示「复习邀请」，接受后发布「复习题」。

选入讨论的内容称为「材料」，其中未经改写的文本称为「原文」，标明内容或证据来自哪里时用「来源」。逐字摘录的内容称为「引文」。

## 学习内容呈现

组件按已发布的形式和顺序呈现 AI 选出的内容，沿用现有字号、阅读宽度和控件规范。窄屏和可访问视图使用相同的公开数据，引文可选择和复制，数值与时间使用等宽数字。引用或资源加载失败时，在原位置显示状态，保留当前焦点和阅读位置。各类型的可选组件、窄屏与可访问呈现见[学习内容呈现技术设计](content-presentation.md#内容类型与呈现)。

## 界面验收

- 覆盖 `320px` 窄屏、桌面、低高度横屏和文字放大至 200% 的场景，确认内容可读、控件可用，长文本可换行或展开阅读。
- 用键盘走一遍主要操作，核对焦点顺序、焦点样式，以及关闭可展开区域后的焦点位置。
- 检查默认、悬停、聚焦、选中、加载、错误和禁用等适用状态，确认重要反馈可以通过文字、形状或辅助技术感知。

## CSS 变量

```css
:root {
  color-scheme: light;
  --color-canvas: #ffffff;
  --color-panel: #ffffff;
  --color-sidebar: #f7f7f8;
  --color-subtle: #f3f3f5;
  --color-hover: #ececef;
  --color-ink: #0f0f10;
  --color-muted: #5d5f66;
  --color-accent: #0f0f10;
  --color-accent-hover: #2e2f34;
  --color-accent-soft: #f0f0f2;
  --color-selected: #e6e6ea;
  --color-on-accent: #ffffff;
  --color-link: #1d5fd1;
  --color-border: #e6e6e9;
  --color-border-strong: #d4d4d9;
  --color-control-border: #8b8d94;
  --color-focus: #2f6fed;
  --color-error: #b3261e;
  --color-error-soft: #fdf1f0;
  --color-disabled: #ededf0;
  --color-disabled-ink: #5d5f66;
  --color-marker: var(--color-ink);
  --color-cover: #0f0f10;
  --color-cover-ink: #ffffff;
  --color-cover-detail: #8b8d94;

  --font-ui: Inter, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif;
  --font-display: var(--font-ui);
  --font-brand: var(--font-ui);
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --text-caption: .8125rem;
  --text-small: .875rem;
  --text-body: 1rem;
  --text-section: 1.0625rem;
  --text-title: 1.375rem;
  --text-hero: clamp(1.5rem, 1.25rem + 1vw, 1.875rem);
  --text-display: clamp(2.25rem, 1.65rem + 3.3vw, 3.75rem);

  --space-1: .25rem;
  --space-2: .5rem;
  --space-3: .75rem;
  --space-4: 1rem;
  --space-5: 1.25rem;
  --space-6: 1.5rem;
  --space-8: 2rem;
  --space-10: 2.5rem;
  --space-12: 3rem;
  --section-gap: clamp(1.5rem, 1rem + 1.5vw, 2.5rem);
  --reading-width: 45rem;
  --page-width: 60rem;
  --sidebar-width: 16rem;
  --sidebar-rail-width: 3.25rem;
  --control-height: 2.75rem;
  --control-height-compact: 2.25rem;
  --control-height-dense: 2rem;
  --radius-control: .5rem;
  --radius-card: .75rem;
  --radius-panel: 1rem;
  --radius-composer: 1.5rem;
  --radius-pill: 999px;
  --shadow-panel: 0 1px 2px rgb(0 0 0 / 4%);
  --shadow-raised: 0 1px 2px rgb(0 0 0 / 4%), 0 8px 24px rgb(0 0 0 / 8%);
  --color-backdrop: rgb(0 0 0 / 40%);

  --layer-sticky: 1;
  --layer-popover: 2;
  --layer-navigation: 3;
  --layer-skip-link: 4;

  --duration-fast: 120ms;
  --ease-standard: cubic-bezier(.2, 0, 0, 1);
}

@media (prefers-reduced-motion: reduce) {
  :root { --duration-fast: 0ms; }
}
```
