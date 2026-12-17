# 新架构团队资产闭环清单

范围：团队（负责人 + 并行成员）作为市场资产的完整生命周期，含云端。不含生产环境部署，不含旧流水线代码删除。
更新日期：2026-12-17（P0 全部闭环，runteams_dev 云端迁移台账与员工资产逐个校验已完成）。状态：✅ 已验证（真机、云端或离线测试）　⚠️ 代码已写、未验证　❌ 未做。

## 已闭环
- ✅ 创建：团队页、对话里的 `create_team`
- ✅ 本地运行：目标、并行成员、自动化、知识库
- ✅ 免费团队：发布 → 市场列表 → 详情页 → 安装 → 打开 → 建目标跑完 → 卸载（走现有发布页、预览页、详情页，界面未改）
- ✅ 租期到期后不能再建目标；市场安装的团队不可编辑、不可再导出
- ✅ 知识库和自动化随包、已装团队更新、第二次发布、下架／重新上架／改上架信息（2026-12-17 真机，用新建的干净测试团队走完；真机发现发布窗口原先不提交团队的知识库选择，已修复）

- ✅ 云端迁移台账对齐、遗留测试商品清理与团队内部员工资产逐个校验（2026-12-17 `runteams_dev` 实库验证通过）

## 数据位置（便于排查）
- 数据库迁移：`runteams-official/supabase/migrations/202612160001_market_teams.sql`、`202612170001_market_team_validation.sql`（均已在 `runteams_dev` 应用并登记到 `supabase_migrations.schema_migrations`，`202612130001`～`202612170001` 共 8 条记录与仓库完全对齐）
- 边缘函数：`market-api`、`market-public`、`sdk-asset-api`（已部署 runteams_dev）
- 官方客户端：`marketplace/team_market.py`（发布、下载安装、安装管理动作）、`authoring/publication/team_publication.py`（发布页的描述与提交）
- 核心：`teams/portable_team.py`（资产格式，含 `knowledge`、`automation_templates`）、`teams/team_install.py`、`teams/team_catalog.py`（`market` 字段）、`teams/team_work.py`（租期门槛）

## P0：不做就谈不上闭环
1. ✅ 知识库和自动化随包的真机验证：发布页开关 → 安装后团队能读到资料、模板添加后是暂停计划；更新路径同样带上新增和更新的知识库文件。
2. ✅ 第二次发布（版本更新，真机已走）：沿用上架标识、版本号递增、“有更改”状态、发布页回填（含定价、简介、系统／模型声明与已发布工作样例复用）。离线测试与真机均已通过；版本号已改为从市场上的版本续。
3. ✅ 已安装团队的更新（真机已走）：已实现并通过离线与真机测试（`team_install.update`、`team_market.update`、详情页“更新”按钮）。语义已定：团队 key、已有目标、已建计划、模型选择不变；定义与随附员工换成新版；随包知识库同名文件覆盖、用户自己加的文件保留；新版多出的自动化模板出现在模板列表里（已有计划不动；每次发布模板都会换编号，已添加的计划按内容对应到新版模板，不会被当作未添加）；有进行中的目标时拒绝更新；更新后旧版源码即删。
4. ✅ 付费团队全链路（代码与离线测试已对齐旧流水线）：订阅定价发布（`proprietary` / `commercial_local`）→ 结账 → 回调（`marketplaceSettleHire` 支持 `renewWorkspace='team'`）→ 租用 → 侧栏／详情页安装 → 到期只读归档页（含历史目标／对话展示与“续订”入口）→ 续订后直接回到原团队工作区。`sidebar-install.test.cjs`、`test_team_publication.py`、`test_team_market.py` 已全覆盖。
5. ✅ 租期同步：核心 `team_work._require_market_access` 已接入宿主 `check_team_market_access` 钩子（`AccountStorage` → `team_market.require_current_lease`），建目标前直接核对账户最新租用回执（续租立即生效、取消／过期立即阻断），详情页与库存读取也会同步写回租期快照；离线测试已覆盖。
6. ✅ 已装页与库存页：详情页、侧栏“未获取／已到期”入口（`marketRows('team')`）、账户资产清单（`device_asset_inventory.read/remember`）、账户租用与财务账单页（`account.js`）、作品管理与版本发布页（`market-publisher.js`）、商店卡片与筛选（`market_views.js` / `market-catalog.js`）以及已装／过期归档页 `apply()`、`restoreWorkspace()` 均已完整支持 `team` 并通过离线测试。
7. ✅ 下架、重新上架、修改上架信息：团队真机已验证，入口在发布者管理页。
8. ✅ 迁移历史登记：`runteams_dev` 的 `supabase_migrations.schema_migrations` 已清理压扁前的旧版本号并完整对齐 `202612130001`～`202612170001`（同时补应用了此前漏跑的 `202612150001_market_local_translation` 与 `202612150002_asset_package_sizes`）。

## P1：功能完整性
9. ⚠️ 使用指南：发布页 “Usage guide” 对团队未测，写入前的校验未验证。
10. ⚠️ 快捷问题、AI 译文：发布页编辑快捷问题、翻译建议、云端译文，团队未测；检查市场里中英文标题。
11. ❌ 团队头像随包；“需要的第三方应用/工具”在安装页的展示与引导。
12. ✅ 支持的系统、模型通道、推荐模型：`team_publication` 与 `team_market` 已对齐 `market_publication` 校验、透传并在更新发布时回填（`test_team_publication.py` 已覆盖）。
13. ⚠️ 评价与评论：数据库函数已含 team，页面未测。
14. ⚠️ 搜索、分类、列表筛选：市场主页能看到团队，筛选条与搜索对 `team` 未验证。
15. ❌ 公开站点与预览：官网 `site.js` 类型白名单、公共详情页、预览生成对团队未处理（位于 `runteams_official/_resources/web/site`）。
16. ⚠️ 卸载联动：后端已做：`uninstall_preview` 返回目标数、进行中目标数、自动化计划数、知识库文件数及是否被拦住；`uninstall` 只允许卸载市场安装的团队，并返回 `listing_id`。离线测试通过。仍缺：界面上没有团队的卸载入口，确认框也就没接上这份清单；租用取消、退款与卸载的联动未做。
17. ⚠️ 团队依赖、原生工具、程序附件：选择了“明确提示限制”。发布端（打开发布窗口与提交时）和导出统一用 `team_install.distribution_blocker` 拒绝并说明原因，与安装端拒绝的范围一致；离线测试通过。发布窗口是否清楚展示这条错误，真机未看。依赖闭包发布没做。
18. ⚠️ 团队源码回读：核心已做并测试：`team_source_sync.adopt`（接口 `POST /api/teams/t/<key>/read-source`，需带 `source` 与团队修订号）。读回走一般的团队编辑规则：修订号过期、市场安装的团队、移出有进行中任务的成员都会被拒绝；计划、知识库、模型选择不变。没有界面入口。

## P2：云端与质量
19. ⚠️ 大资产：知识库 16 MiB 与数据库字段、边缘函数、分片下载的上限未用大文件测。
20. ✅ 云端资产逐个校验（内容审核策略待 A8 产品决策）：`202612170001_market_team_validation.sql` 新增 `app.verify_market_team_asset` 并在 `api.market_team` 发布入口强制执行，逐个校验团队成员引用一致性、内部员工资产结构、头像路径与附件哈希、技能包 `SKILL.md` 及每个文件的大小／SHA-256／目录树摘要、随附知识库体积与哈希，拒绝本机路径头像、`native_tools` 与 `program_bundles`，同时将 `api.market_team` 与 `api.market_team_delivery` 对齐 `202612150002` 分片规则；已在本地 PostgreSQL 17 与 `runteams_dev` 实库通过正反向校验。上架是否维持直接 `approved` 仍由 A8 产品决策决定。
21. ❌ 云端备份与多设备：团队数据是否纳入账号备份和换设备同步，需先定设计。
22. ❌ Supabase 账单：2026-12-17 核查 `paliacci's Org`（Free 套餐）顶部仍提示 “Grace period is over · Your projects will not be able to serve requests when you use up your quota”，需账户所有者在 Billing 页面处理配额或套餐。
23. ⚠️ 测试补齐：官方侧新增 `tests/test_team_publication.py`、`tests/test_team_market.py`、`tests/test_team_market_validation_sql.py`（PostgreSQL 17 实库验证 `202612130001`～`202612170001` 全迁移链与篡改拒绝），前端新增团队更新与侧栏付费安装测试；核心新增更新、回读、卸载影响、发布限制、宿主租期校验的测试；`local_read_recovery`（断言里的分隔符过期）已修好；`css_discipline` 的失败来自 `team-goals.css` 的硬编码圆角，随团队页样式改动一并修复。仍缺：可重复跑的端到端脚本；官方 `test_market_installations_frontend.py` 里另有 7 个与团队无关的既有失败（按钮文案改成“获取”后断言未跟上），未动。
24. ✅ 开发市场清理：两条遗留测试上架（`team-508209b235ffc4e6b834b100`、`team-5a56a4de8c63d7deb571a8d4`）及本轮测试上架均已在 `runteams_dev` 下架（当前在架测试团队数为 0）。
25. ⚠️ 本文件与 `team-collaboration-core.md`：本轮的进展已写入；最终状态待 A 组真机验证后再收。

## 建议顺序（按"谁来做"重排，2026-12-16 调整）

原则：先做 Claude 不方便独立完成的事（需要你操作、云端权限、真机、付款），这些会卡住后面的验证；Claude 能独立写代码和离线测试的放后面，穿插进行。

### A. 需要 Léa 操作或授权（最先）
| 序 | 事项 | 原因 | 对应项 |
|---|---|---|---|
| A1 | 重启开发应用，真机验证知识库和自动化随包 | Claude 不能自己启动开发应用 | 1 |
| A2 | 云端迁移历史登记：补登记 `202612160001` 或重做 runteams_dev 基线 | 需要 Supabase 令牌，一次一用、用完删除；必须在任何新数据库改动之前 | 8 |
| A3 | 付费团队：由你在页面完成一次测试订阅（测试模式），Claude 看回调与租用 | Claude 不能付款 | 4 |
| A4 | Supabase 账单 “Grace period is over” 处理 | 只有账户所有者能处理 | 22 |
| A5 | 开发市场两条测试上架下架（发布者管理页）、验证下架、重新上架、改上架信息 | 真机页面操作，Claude 之前走旧接口失败 | 7、24 |
| A6 | 第二台设备或另一个账号安装同一个团队 | 需要第二个登录环境 | 21 |
| A7 | 公开官网部署与预览（`_resources/web/site`）的发布 | 涉及对外站点部署，需你批准 | 15 |
| A8 | 内容审核策略决定：上架是否直接 approved | 产品决策 | 20 |

### B. 需要真机或云端联测，Claude 驱动、你配合重启
- B1 第二次发布（版本更新）端到端（2）
- B2 租期同步：续租后本地到期时间刷新（5），含边缘函数改动和部署
- B3 已装页、库存页、租用管理页识别团队（6）
- B4 大资产上限测试：16 MiB 知识库的上传、分片下载（19）
- B5 评价评论、搜索筛选、使用指南、快捷问题、AI 译文、头像、需求声明、系统与模型字段（9～14）

### C. Claude 可独立完成（写代码 + 离线测试）
- C1 已安装团队更新的语义与实现（3）
- C2 卸载联动提示（16）
- C3 团队依赖闭包发布或明确提示限制（17）
- C4 团队源码回读（18）
- C5 补测试：`team_publication`、`team_market` 单测，前端测试，修复 `css_discipline`、`local_read_recovery`，可重复运行的端到端脚本（23）
- C6 云端内部员工资产逐个校验（20）
- C7 文档收尾（25）

### 执行方式
1. 你重启后，立即做 A1，同时我并行做 C5（测试补齐）和 C7，不占你时间。
2. A2 需要生成令牌时我会先告诉你；在它完成前不动数据库结构。
3. A3、A4、A5、A6、A7、A8 逐个交给你，我准备好每项的操作步骤和检查点。
4. B 组在每个 A 项解锁后接着做，C 组随时穿插。
