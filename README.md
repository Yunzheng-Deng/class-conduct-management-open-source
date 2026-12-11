# 班级考勤操行分管理系统

班级考勤、操行分、名单、公示、意见反馈和审计管理。公开仓库包含三个部署版本的源码，所有数据库均从空库初始化。

| 目录 | 用途 |
| --- | --- |
| [pages](pages) | 当前主线，使用 Cloudflare Pages、Functions 和 D1，支持双班、导员权限和表格导出 |
| [standalone](standalone) | 独立部署版，使用 Node.js 24+ 与 SQLite |
| [legacy-worker](legacy-worker) | 早期 Cloudflare Workers 版，供迁移和维护参考 |

## 独立部署版

进入 standalone 后运行 `npm run setup` 和 `npm start`。浏览器打开 `http://localhost:3000`，使用本地 .env 文件中的 SETUP_KEY 初始化。新账号的临时密码由系统随机生成，首次登录后修改。

## Cloudflare Pages 版

1. 进入 pages，创建两个新的 D1 数据库。将 wrangler.example.toml 复制为 wrangler.toml，填写实际的项目名和数据库配置。示例班级编号为 10001 和 10002。
2. 登录 Wrangler 后，在两个新库中分别运行 `npx wrangler d1 execute DB --remote --file=schema.sql` 与 `npx wrangler d1 execute DB_10002 --remote --file=schema.sql`。
3. 创建 Pages 项目，从 pages 目录运行 `npx wrangler pages deploy public`。在 Pages 项目中设置随机 SETUP_KEY 作为 Secret，再打开站点初始化主班。初始化第二个班时，将同样的部署配置用于临时初始化环境，在该环境里将 DB 指向第二个空库。
4. 只有需要导员账号时才配置 advisor_accounts 和 advisor_classes。对照 schema.sql 将导员放在主班数据库，用 src/worker.js 的 hashPassword 函数生成密码摘要，再按需授予班级访问权限。
5. Excel 导出使用空白通用模板，按学号顺序填充本学期名单。模板容量为每班 47 人。

Pages 的 [Agent JSON API 和 Node.js 命令行](pages/AGENT_API.md)按班级签发个人令牌，并内置零依赖 [MCP 接入服务](pages/MCP.md)（支持云端 Streamable HTTP 供手机/云端 Agent 免电脑直连，以及本地 `stdio`）。班长、班委仅可写本班，导员按授权班级签发并使用独立令牌。已有部署如还未初始化令牌表，请在各班数据库执行 `pages/agent-api-schema.sql`。

## D1 免费额度与已有部署升级

已有部署先完整导出备份，再在每个班库执行 `pages/audit-query-index.sql`（例如在 pages 目录运行 `npx wrangler d1 execute DB --remote --file=audit-query-index.sql`，其他班库替换绑定名）。此迁移仅为修订日志增加查询索引，可重复执行，不修改账号或记录；新建库的 schema.sql 已包含索引。考勤列表判断“已修订”时使用索引，避免逐条全表扫描日志。

免费读取或写入额度用尽时接口返回 HTTP 503、D1_READ_LIMIT 或 D1_WRITE_LIMIT，并提供 Retry-After；页面说明每天北京时间 08:00 重置。增加索引不会补回当天已经消耗的额度。服务器诊断日志不记录请求体、密码或接入令牌。

## 意见反馈

所有登录用户可提交考勤操行分反馈并查看本人记录，班长可查看和处理本班反馈。开发者反馈提供“使用问题”和“功能建议”两类，提交入口供登录用户使用，跨班收件箱仅 wrangler.example.toml 中指定的开发者账号可查看。已有 Pages 项目需先完整备份，再在两个班库分别执行 `developer-feedback-schema.sql`；新部署的 `schema.sql` 已包含所需表。已有反馈表的部署须在两班库分别执行一次 `feedback-topics-upgrade.sql`，为考勤和操行分问题增加分类；新建库可跳过。

## 操行分公示

公示只需上传原表格式的 Excel，自动生成包含全班记录和全部列的预览图。班长可修改当前学期公示的日期、重新上传表格或确认删除；修改和删除追加审计记录，原始记录及公示编号保留，其他账号只读查看。无需数据库结构升级。

## 视觉样式

Pages 使用低饱和绿色的 Liquid Glass 风格，材质样式集中在 `public/liquid-glass.css`。导航、顶栏和弹窗使用半透明模糊、白色内高光与柔和阴影，表格保持清晰的阅读底色；支持系统减少透明度、减少动态效果及高对比度设置，不支持背景模糊的浏览器使用实色材质回退。导航选中项采用凸起玻璃胶囊，样式在 `public/capsule-nav.css`；滚动条样式在 `public/scrollbars.css`，手机滑动时显示并于停止约 1 秒后隐藏，电脑和平板侧栏固定且无内部滚动条。公示列表使用 240px 高的局部缩略图，点击查看完整表格。

## 旷课小节统计

系统与 Excel/PDF 导出使用“旷课小节次数”：有效旷课记录按扣分每 2 分折算 1 小节，修改、作废或恢复时统计同步变化，请假和迟到仍按次数统计。导出表头在原列宽内换行。`pages/attendance-count-exclusions.json` 可列出不计小节数的特定军训旷课记录 ID；公开示例为空，实际班级配置由部署者私下维护。排除只影响小节统计，不改原始记录或扣分。旧公示保留其原始次数表头，新公示记录上传文件的表头。

## 身份同步与免费额度

网页通过正常认证接口的响应附带当前角色，复用已有数据库认证查询，不新增查询。空闲前台页面使用学生 60 秒、班委/班长 30 秒的兜底检查；后台和断网暂停，回到前台时合并核对，同账号标签页共享结果并优先通过 Web Locks 避免重复。网络失败采用退避，并遵守 Retry-After。旧版本身份响应不会覆盖更新后的角色。所有写入仍由后端实时校验权限，页面未刷新也无法继续越权写入。更新后刷新页面即可生效。

## 许可证

项目原创源码使用 MIT 许可证。第三方库和字体的原许可证随各目录中的 THIRD_PARTY_NOTICES.md 一同提供。
