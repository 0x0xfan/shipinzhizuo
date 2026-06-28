# 知识类口播视频生成工作台

这是一个本地 Node.js 工作台，用来把飞书文案、配图素材、风格库和语音配置整理成知识类横屏视频的生产输入。

当前主线是：

```text
文案生成 -> 语音合成配置 -> 视频生成
```

界面里保留了三个配置入口：

- `风格库`：管理文案风格和画面风格。
- `模型接口`：配置文案改写模型和价格估算。
- `语音接口`：配置 MiniMax / 火山引擎语音合成参数。

## 启动

```powershell
npm install
npm run ui:dev
```

默认地址：

```text
http://127.0.0.1:4177/
```

也可以指定端口：

```powershell
$env:PORT=4178
npm run ui:dev
```

## 配置

复制环境变量样例：

```powershell
Copy-Item .env.example .env.local
```

常用配置：

```text
OPENAI_API_KEY=your_api_key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4.1

MINIMAX_API_KEY=
VOLCENGINE_TTS_ACCESS_TOKEN=
```

`.env.local` 只保留在本地，不提交到 Git。

## 风格库

`workbench_style_library.json` 里每个风格分成两块：

- `copy_style`：文案提示词、负面提示词、来源说明。
- `visual_style`：画面风格、背景图、版式、字体、素材展示、动效和字幕规则。

UI 里的 `生成风格` 和 `视频风格` 共用同一个 active style。后续新增风格时，复制一套 preset，再分别调整文案风格和画面风格即可。

## 主要目录

```text
workbench-ui/                 本地工作台前端
scripts/                      本地 API、飞书导入、改写、剪映草稿相关脚本
workbench_config.json          非敏感配置
workbench_style_library.json   风格库
```

以下目录是本地运行产物，默认不提交：

```text
out/
work/
workbench_imports/
workbench_rewrites/
workbench_trials/
jianying_drafts/
```

## 常用命令

```powershell
npm run lint
npm run ui:dev
```

剪映模板相关脚本仍保留在 `scripts/` 中，生成的 `jianying_*.json` 是本地能力快照，默认忽略；需要时可以重新跑对应脚本生成。

## 外部依赖说明

- 飞书导入依赖本机可用的 `lark-cli` 或对应 Node CLI 入口。
- 文案改写依赖 OpenAI 兼容接口。
- 语音合成配置目前保存 MiniMax / 火山引擎参数，真实合成链路仍需接入测试音频和时间轴。
- 视频生成页目前是 Remotion 画面规划/渲染链路的承接入口，后续需要接实际渲染端点。
