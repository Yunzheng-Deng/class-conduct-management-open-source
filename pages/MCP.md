# MCP 接入说明（P2）

在 [Agent API v1](AGENT_API.md) 之上提供一套零第三方依赖的 MCP 服务，同时支持**云端 Streamable HTTP**（手机端支持远程 MCP 的 AI、云端 Personal Agent 免电脑直连）和**本地/云电脑 `stdio`**（Codex、Antigravity 等本地或带终端环境）。两种方式共享同一套工具定义、班级权限、预览确认机制与审计留痕，无需新增数据库表。

## 连接方式

先登录网页，在「个人设置 → 接入令牌」签发令牌（支持 1 天、7 天、30 天或永久）。所有凭证均由客户端本地运行环境或安全配置注入，不要写入代码仓库。

### 方式一：云端 Streamable HTTP（手机 / 云端 Agent / 远程直连推荐）

部署到 Cloudflare Pages 后即自动生效，不需要本地电脑开机或额外服务器：

- **Endpoint**：`https://<你的站点>/api/agent/v1/mcp`
- **传输协议**：Streamable HTTP（无状态 `POST` JSON-RPC 2.0）
- **鉴权头**：`Authorization: Bearer <个人接入令牌>`

参考模板：[mobile-remote-mcp.json](examples/mcp/mobile-remote-mcp.json)、[codex.config.toml](examples/mcp/codex.config.toml)。

### 方式二：本地 / 云电脑 `stdio`（Node.js 24+，零依赖）

设置环境变量 `CONDUCT_AGENT_URL`（线上须为 HTTPS，本地回环可用 HTTP）和 `CONDUCT_AGENT_TOKEN`，启动命令：

```sh
node pages/tools/mcp.mjs
```

参考模板：[codex.config.toml](examples/mcp/codex.config.toml)、[antigravity.mcp_config.json](examples/mcp/antigravity.mcp_config.json)、[workspace-agent-guide.md](examples/mcp/workspace-agent-guide.md)。

## 工具清单

| 工具名 | 性质 | 说明 |
| --- | --- | --- |
| `get_context` | 只读 | 获取令牌所属班级、账号角色、当前学期 ID 及北京时间当天日期与星期 |
| `list_semesters` | 只读 | 查询当前学期与已归档学期（归档学期只读） |
| `list_students` | 只读 | 查询班级名单与 `member_id`；传 `students` 筛选时附带 `lookup.missing`（未找到）与 `lookup.ambiguous`（重名）提示 |
| `query_scores` | 只读 | 查询学期操行分汇总（`summary`，十分之一分为单位）与加扣分明细（`rows`） |
| `query_attendance` | 只读 | 查询考勤明细（`rows`）与有效统计（`totals`）；无具体日期历史汇总仅计入整学期统计，指定日期或区间时排除 |
| `preview_write` | 预览 | 校验 1 至 12 条考勤或手工操行分的新增/更正/作废并生成 15 分钟有效 `previewId` 与 `deltaTenths`，不改动正式数据 |
| `commit_write` | 写入（建议审批） | 需显式传 `confirmed: true` 才正式提交；同一 `previewId` 重复提交幂等返回原回执 |

## 对话与批量材料规范

MCP 握手 `instructions` 已向客户端声明以下业务约定：

1. **北京时间日期解析**：相对日期（今天、昨天、本周）先调 `get_context` 按 `beijingTime` 换算为 `YYYY-MM-DD`。
2. **默认考勤扣分口径**：迟到扣 `2` 分；旷课一小节扣 `2` 分，旷课一大节（两小节）扣 `4` 分；请假不扣分，`reason` 仅填纯原因（如“生病”“身体不适”，网页会自动显示为“因…请假”）。
3. **歧义先问再写**：遇到重名、查无此人或课节单位不明（如只说“旷了一节”未说明大节还是小节），先请用户核对。
4. **先预览、后审批确认**：新增、更正、作废均先调用 `preview_write` 展示影响，获用户明确确认后再调 `commit_write`；建议在客户端为 `commit_write` 开启写入审批。取消时不调用 `commit_write`，正式数据保持不变。
5. **从图片、表格、文档批量登记**：原始文件由客户端本地读取，先生成待核对清单，每行注明原材料出处（图片区域、表格工作表与行号、文档段落）并对识别不清的字段标“待核对”；用户核实后再仅提交核实后的结构化字段（超过 12 条自动分批）。

## 本地验收

在 `pages` 目录下运行（Node.js 24+）：

```sh
npm test
```

如需交互式连本地虚构双班环境验证客户端接入（虚构班委 `A002`、学生 `A003`、二班班委 `B002`，密码均为 `Fictional-P1-2026`）：

```sh
node tests/fixture.mjs
```

打开 `http://127.0.0.1:8788` 登录后在「个人设置 → 接入令牌」签发令牌，将客户端指向 `http://127.0.0.1:8788/api/agent/v1/mcp`（Streamable HTTP）或以 `CONDUCT_AGENT_URL=http://127.0.0.1:8788` 启动 `node tools/mcp.mjs`（`stdio`），即可完整验证自然语言查询、自动匹配扣分、审批确认增改废、取消无变化及网页一致性。
