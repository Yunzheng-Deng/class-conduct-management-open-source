# Agent API v1

登录主班级，在「个人设置 → 接入令牌」签发只读令牌。开源示例中主班级号为 10001，使用 DB 绑定。学生只能查询本人。已有读写令牌须重新签发为只读令牌。停用账号、修改密码或撤销令牌后，将拒绝使用原令牌。

已有部署如还未创建令牌表，在主班级 D1 执行 agent-api-schema.sql。新库 schema.sql 已包含相应表。

## 查询

接口前缀为 /api/agent/v1，每次请求需带 Authorization: Bearer <令牌>。class 参数如有提供，必须为主班级。semester 接收学期 ID，省略时查询当前学期。student 可重复传入，按学号或完整姓名匹配。

| GET 路径 | 参数 | 响应 |
| --- | --- | --- |
| `/context` | `class` | 班级、当前账号、当前学期 ID |
| `/semesters` | `class` | 班级的当前及归档学期 |
| `/students` | `class`、`semester`、`student` | 名单、学号、姓名和学期成员 ID |
| `/scores` | `class`、`semester`、`student`、日期、`status`、`page` | `summary` 为学期总分和加扣分，`rows` 为筛选后的变动明细 |
| `/attendance` | `class`、`semester`、`student`、日期、`kind`、`status`、`page` | `rows` 为考勤明细，`totals` 为相同条件下的有效考勤统计 |

日期支持 `date=YYYY-MM-DD` 或 `from`、`to`，范围含起止两日。`kind` 可为 `leave`、`absent`、`late`，`status` 可为 `valid`、`void`。明细每页 100 条，`count` 为筛选后总条数。响应中的分值以十分之一分为单位，例如 `-20` 表示扣 2 分。无具体日期的历史考勤汇总计入所属学期的统计，指定日期或范围时排除。

## 命令行与本地验收

在 pages 目录使用 Node.js 24+，设置 CONDUCT_AGENT_URL 和 CONDUCT_AGENT_TOKEN 后运行 node tools/agent.mjs --help。运行 npm test 验证两班隔离、账号权限及命令行查询。
