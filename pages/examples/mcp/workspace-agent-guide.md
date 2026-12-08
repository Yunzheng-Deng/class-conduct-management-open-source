# 班务 Agent 工作区 MCP 接入片段

将以下规则按需合并到班务工作区的 `Agent.md` 或本地技能说明中，并在本机运行时环境注入 `CONDUCT_AGENT_URL` 与 `CONDUCT_AGENT_TOKEN`（不在仓库保存任何真实班级、名单或令牌）。

## 工具使用规则

1. **查询与统计**：查询学生名单、考勤或操行分时，直接调用 `get_context`、`list_students`、`query_attendance`、`query_scores`；相对日期按 `get_context` 返回的 `beijingTime` 解析。
2. **自然语言登记匹配**：
   - 迟到默认 `deductionPoints: 2`；
   - 旷课一小节 `deductionPoints: 2`，旷课一大节（两小节）`deductionPoints: 4`；
   - 请假不扣分，`reason` 仅填纯原因（如“身体不适”）；
   - 遇到 `list_students` 返回 `missing` / `ambiguous`，或课节单位未明确区分大节与小节时，先请用户核对。
3. **两段式确认写入**：新增、更正、作废必须先调用 `preview_write` 并展示逐条变更及分值差，获用户明确同意后再调 `commit_write(confirmed: true)`；取消时不做提交。
4. **图片 / 表格 / 文档批量登记**：
   - 原始材料仅在客户端本地解析，不直接上传至业务后端；
   - 先输出待核对表格，包含：`序号 | 原材料出处（图片区域/表名行号/文档段落） | 学生（学号/姓名） | 日期 | 课节 | 类型/事由 | 分值 | 状态（已匹配 / 待核对）`；
   - 用户确认并补齐「待核对」项后，再按每批最多 12 条调用 `preview_write` 与 `commit_write`。
