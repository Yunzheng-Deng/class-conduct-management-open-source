# Agent API v1

登录后在「个人设置 → 接入令牌」签发。班长、班委只能签发本班令牌。导员先切换到获授权的班级，并为该班单独签发。每个令牌固定属于签发时的班级，学生的只读令牌仅可查询本人。班干部和导员的读写权限沿用网页业务权限，修订日志按实际操作人留痕。签发权限由账号角色自动决定，有效期可选 1 天、7 天、30 天或永久。永久令牌同样支持撤销，停用账号或改密后会失效。

已有部署在每个班级 D1 执行 `agent-api-schema.sql`（可重复执行，幂等升级去重触发器、审计视图、本地导员授权表，并按审计历史回填撤销升级前曾停用/降级的旧令牌与未版本化的旧导员令牌）。新部署的 `schema.sql` 已包含所需表。

所有班库的导员 Agent 接入均要求目标班库的 `advisor_class_grants` 存在有效版本行（`active=1`）。启用、撤权和重新授权按以下顺序在目标班库执行；导员网页改密会自动轮换全部绑定班库的 `grant_version` 并撤销旧令牌：

```sh
npx wrangler d1 execute DB --remote --file=agent-api-schema.sql
# 启用导员本地版本化授权（各班库分别执行，替换班号、导员 ID 与版本号）
# INSERT INTO advisor_class_grants (class_number,advisor_id,grant_version,active,updated_at) VALUES ('10001','advisor','grant-v1',1,'2026-01-01T00:00:00.000Z');
# 撤权时先在目标班库停用本地授权并撤销令牌，再移除中心 advisor_classes：
# UPDATE advisor_class_grants SET active=0,updated_at='...' WHERE class_number='10002' AND advisor_id='advisor';
# UPDATE agent_tokens SET revoked_at=COALESCE(revoked_at,'...') WHERE class_number='10002' AND account_type='advisor' AND account_id='advisor';
# 重新授权时必须换用新 grant_version，旧令牌不会复活：
# UPDATE advisor_class_grants SET active=1,grant_version='grant-v2',updated_at='...' WHERE class_number='10002' AND advisor_id='advisor';
```

## 查询

前缀为 `/api/agent/v1`。每个请求使用 `Authorization: Bearer <令牌>`。可选的 `class` 参数必须与令牌所属班级一致。`semester` 接收学期 ID，省略时查询当前学期。可重复传 `student`，按学号或完整姓名匹配，重名时返回该令牌可见的所有匹配人。写入时从匹配结果选择具体 `member_id`。

| GET 路径 | 参数 | 响应 |
| --- | --- | --- |
| `/context` | `class` | 班级、当前账号、当前学期 ID |
| `/semesters` | `class` | 班级的当前及归档学期 |
| `/students` | `class`、`semester`、`student` | 名单、学号、姓名和学期成员 ID |
| `/scores` | `class`、`semester`、`student`、日期、`status`、`page` | `summary` 为学期总分和加扣分，`rows` 为筛选后的变动明细 |
| `/attendance` | `class`、`semester`、`student`、日期、`kind`、`status`、`page` | `rows` 为考勤明细，`totals` 为相同条件下的有效考勤统计 |

日期支持 `date=YYYY-MM-DD` 或 `from`、`to`，范围含起止两日。`kind` 可为 `leave`、`absent`、`late`，`status` 可为 `valid`、`void`。明细每页 100 条，`count` 为筛选后总条数。响应中的分值以十分之一分为单位，例如 `-20` 表示扣 2 分。无具体日期的历史考勤汇总计入所属学期的统计，指定日期或范围时排除。

## 写入

1. `POST /preview` 接收 `semesterId` 和 `operations`，每批 1 至 12 条。允许把多名学生、不同考勤类型和手工操行分放进同一批。预览显示学生、日期、课节、修订前后内容及 `deltaTenths`（本条操作造成的实际分数变化）。
2. 核对预览后，在 15 分钟内用同一令牌调用 `POST /commit`，请求体为 `{"previewId":"…","confirmed":true}`。回执包含记录 ID、版本及考勤关联扣分的 `scoreId`。同一个已提交预览重复确认会返回原回执。

```json
{
  "semesterId": "Acurrent",
  "operations": [
    {"type":"attendance","action":"create","memberId":"Acurrent-alpha","date":"2026-10-12","kind":"late","timeText":"上午第一大节","deductionPoints":2},
    {"type":"attendance","action":"create","memberId":"Acurrent-beta","date":"2026-10-12","kind":"leave","periods":[3,4],"reason":"测试请假"},
    {"type":"score","action":"create","memberId":"Acurrent-beta","date":"2026-10-12","reason":"测试活动","points":5,"source":"虚构活动"}
  ]
}
```

考勤的 `timeText` 为网页使用的课节说明，旧式数字课节也可通过 `periods` 提交。迟到、旷课填写 `deductionPoints`，请假填写 `reason`。手工操行分用 `points` 提交实际分数，最多一位小数，加减分分别使用正数和负数。

更正和作废使用 `id`、当前 `version` 和 `explanation`。更正考勤需提交更正后的考勤字段。更正操行分时填写日期，可一并修改 `reason` 和 `points`，或同时省略这两个值沿用原值。作废只需记录类型、`action`、ID、版本和原因。关联扣分通过更正或作废对应考勤处理。归档学期只能查询。

```json
{"type":"attendance","action":"update","id":"考勤ID","version":1,"date":"2026-10-12","kind":"absent","timeText":"上午第一大节","deductionPoints":4,"explanation":"核对后改为旷课"}
```

校验失败时返回 JSON `error`，逐行问题带 `row`。确认为有意重复的事项可以在该条新增或更正操作填 `"confirmDuplicate":true` 后重新预览。预览过期、记录版本过旧或整批保存失败时，根据错误重新查询或预览。

## 命令行与本地验收

在 `pages` 下使用 Node.js 24+。设置 `CONDUCT_AGENT_URL` 为服务地址，令牌通过本地环境变量 `CONDUCT_AGENT_TOKEN` 传入。将上面的虚构写入示例保存为 `batch.json` 后可用如下命令。

```sh
node tools/agent.mjs context
node tools/agent.mjs students --student A003 --student A004
node tools/agent.mjs scores --student A003
node tools/agent.mjs attendance --date 2026-10-12 --kind late --status valid
node tools/agent.mjs preview --file batch.json
node tools/agent.mjs commit --preview <预览回执中的ID> --confirm
```

运行 `npm test` 完成双班 API、CLI 与 MCP 验收。支持在 Codex、Antigravity 及手机/云端远程 MCP 客户端直接接入，详见 [MCP 接入说明](MCP.md)。
