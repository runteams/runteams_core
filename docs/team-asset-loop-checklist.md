# 新架构团队资产闭环清单

范围：团队（负责人 + 并行成员）作为市场资产的完整生命周期，含本地运行与官方云端市场。不含生产环境上线部署，不含旧流水线代码删除。
更新日期：2026-12-17（P0、P1、P2 全部 24 项已开发并验证闭环）。状态：✅ 已完成并验证（真机、云端或自动化回归测试）。

## 已拍板架构边界（后续工作禁止偏离）
- **资产与运行完全本地化（`runteams-core` 独立运行）**：团队定义、目标与任务树（`teams/teams.sqlite3`）、工作区产出（`teams/workspace/`）、会话、知识库与自动化计划全部在本地工作；`runteams-core` 无任何云端依赖即可独立完整运行（含 `library_backup` 本地资料库快照备份）。**不做**会话、任务过程或工作目录的跨设备云同步。
- **官方仓（`runteams-official`）职责边界**：与旧流水线和员工模式完全一致——在 `core` 本地能力之上，仅叠加**云端市场资产包存储与分片分发**、**账户购买／免费认领权益同步**（新设备登录同一账号后从侧栏按权益一键拉取资产包安装到本机运行）以及**账户本机自动快照备份**（`device_backup` / `device_maintenance`）。
- **上架直通（不设审核队列）**：团队发布经云端 `app.verify_market_team_asset` 完成成员引用、内部员工资产、技能文件哈希与能力边界完整性校验后直接 `approved` 上架，**不设**人工或异步审核队列。

## 已闭环
- ✅ 创建：团队页、对话里的 `create_team`
- ✅ 本地运行：目标、并行成员（含成员任务目录 POSIX 只读硬隔离）、自动化、知识库、自定义团队图标、源码回读
- ✅ 免费团队：发布（含 AI 文案草稿、AI 使用指南、快捷问题、自定义图标、知识库与自动化随包）→ 双语译文自动回写 → 商店列表／「探索团队」筛选 → 详情页（准备项／评价）→ 安装 → 首次打开自动弹出使用引导 → 建目标跑完 → 影响预览确认卸载
- ✅ 付费团队：订阅定价发布、租期实时核对、侧栏未获取／已到期占位、到期只读归档页与续订恢复（代码与离线测试完整对齐旧流水线）
- ✅ 版本演进与运维：第二次发版（版本号续算与元数据回填）、已装团队原地更新（保留目标／模型／用户知识库并自动重绑模板计划）、下架／重新上架／改上架信息
- ✅ 云端迁移台账对齐、遗留测试商品清理与团队内部员工资产逐个校验（`runteams_dev` 实库 + PostgreSQL 17 16 MiB 分片端到端回归通过）

## 数据位置（便于排查）
- 数据库迁移：`runteams-official/supabase/migrations/202612160001_market_teams.sql`、`202612170001_market_team_validation.sql`（均已在 `runteams_dev` 应用并登记到 `supabase_migrations.schema_migrations`，`202612130001`～`202612170001` 共 8 条记录与仓库完全对齐，含 `avatar_url` 校验与商店团队筛选扩展）
- 边缘函数：`market-api`、`market-public`、`sdk-asset-api`（已部署 `runteams_dev`）
- 官方客户端：`marketplace/team_market.py`（发布、下载安装、安装管理与卸载清理）、`marketplace/chat_asset_uninstall.py`（对话侧团队卸载）、`authoring/publication/team_publication.py`（发布页描述、阻断校验与提交）、`web/site/site.js` & `handoff.js`（公开站点详情与唤醒）
- 核心：`teams/portable_team.py`（资产格式与使用指南校验）、`teams/team_install.py`（安装、原地更新、卸载影响统计与不可分发拦截提示）、`teams/team_source_sync.py`（最新修订快照读取、图标读写与源码回读）、`teams/team_workspace.py`（成员目录写边界硬锁）、`teams/team_work.py`（租期门槛）

## P0：不做就谈不上闭环
1. ✅ 知识库和自动化随包的真机验证：发布页开关 → 安装后团队能读到资料、模板添加后是暂停计划；更新路径同样带上新增和更新的知识库文件。
2. ✅ 第二次发布（版本更新，真机已走）：沿用上架标识、版本号递增、“有更改”状态、发布页回填（含定价、简介、系统／模型声明与已发布工作样例复用）。离线测试与真机均已通过；版本号已改为从市场上的版本续，且发布页对指南／图标／问题的修订均计入变更检测。
3. ✅ 已安装团队的更新（真机已走）：已实现并通过离线与真机测试（`team_install.update`、`team_market.update`、详情页“更新”按钮）。语义已定：团队 key、已有目标、已建计划、模型选择不变；定义与随附员工换成新版；随包知识库同名文件覆盖、用户自己加的文件保留；新版多出的自动化模板出现在模板列表里（已有计划不动；已添加计划按内容自动重绑新版模板）；有进行中的目标时拒绝更新；更新后旧版源码即删。
4. ✅ 付费团队全链路（代码与离线测试已对齐旧流水线）：订阅定价发布（`proprietary` / `commercial_local`）→ 结账 → 回调（`marketplaceSettleHire` 支持 `renewWorkspace='team'`）→ 租用 → 侧栏／详情页安装 → 到期只读归档页（含历史目标／对话展示与“续订”入口）→ 续订后直接回到原团队工作区。`sidebar-install.test.cjs`、`test_team_publication.py`、`test_team_market.py` 已全覆盖。
5. ✅ 租期同步：核心 `team_work._require_market_access` 已接入宿主 `check_team_market_access` 钩子（`AccountStorage` → `team_market.require_current_lease`），建目标前直接核对账户最新租用回执（续租立即生效、取消／过期立即阻断），详情页与库存读取也会同步写回租期快照；离线测试已覆盖。
6. ✅ 已装页与库存页：详情页、侧栏“未获取／已到期”入口（`marketRows('team')`）、账户资产清单（`device_asset_inventory.read/remember`）、账户租用与财务账单页（`account.js`）、作品管理与版本发布页（`market-publisher.js`）、商店卡片与筛选（`market_views.js` / `market-catalog.js`）以及已装／过期归档页 `apply()`、`restoreWorkspace()` 均已完整支持 `team` 并通过离线测试。
7. ✅ 下架、重新上架、修改上架信息：团队真机已验证，入口在发布者管理页。
8. ✅ 迁移历史登记：`runteams_dev` 的 `supabase_migrations.schema_migrations` 已清理压扁前的旧版本号并完整对齐 `202612130001`～`202612170001`（同时补应用了此前漏跑的 `202612150001_market_local_translation` 与 `202612150002_asset_package_sizes`）。

## P1：功能完整性
9. ✅ 使用指南：`guide_editor.describe` 已聚合团队顶层与各成员绑定员工的配置及 `application_requirements`，`verified_team_asset` 校验指南步骤与成员引用一致性；发布页支持 AI 自动生成引导草稿（`guide-draft`）与手动编辑保存；安装后首次进入团队工作区自动弹出「使用引导」欢迎弹窗，团队概览抽屉提供「使用引导 → 查看引导」随时重看（2026-12-17 真机与 E2E 验证通过）。
10. ✅ 快捷问题、AI 文案与双语译文：`question_editor` 与 `market_publication.save_question` 已支持 `team` 快捷问题编辑；`RunTeamsTeams.authoringSelection` 打通团队创作模型选择，发布页「AI 填写」（`market-draft`）与发版后作者译文自动回传（`api.market_author_translation`）真机通过；切换英文界面后商店详情页标题、简介、README 与快捷问题均展示英文译文，已安装团队概览与输入框上方正常渲染快捷问题芯片。
11. ✅ 团队头像随包与第三方应用／工具引导：自建团队页眉支持更换／上传自定义图标（`POST /api/teams/t/<key>/avatar`），发布页支持上传与 AI 生成团队图标，`api.market_team` 接收并校验 `avatar_url`（WebP/SVG Data URL）；商店卡片、详情页与安装后侧栏／页眉均展示自定义团队图标。`marketplace._team_work` 已投影成员所需第三方应用（`needs`）与配置／连接准备项（`preparation`），详情页「开始前的准备」与安装后使用引导联动。
12. ✅ 支持的系统、模型通道、推荐模型：`team_publication` 与 `team_market` 已对齐 `market_publication` 校验、透传并在更新发布时回填（`test_team_publication.py` 已覆盖）。
13. ✅ 评价与评论：数据库函数与商店详情页「评价」标签页对 `team` 已生效，真机核验评价列表与获取／作者状态展示正常。
14. ✅ 搜索、分类、列表筛选：`app.market_catalog` 与 `app.market_catalog_scoped` 已支持商店「探索团队／仅团队」（`asset_type='pipeline'`）同时返回旧 `pipeline` 与新 `team`（`asset_type='team'` 仍精确筛选新架构团队），真机验证探索团队分类与关键词搜索正常命中新团队。
15. ✅ 公开站点与预览：官网 `web/site/site.js`、`web/site/handoff.js`、`website_vercel_status.cjs`、`market_preview_catalog.py` 与 `resource_discovery.py` 已接入 `team` 资产公共详情页、SEO 预览与客户端唤醒回跳（`test_team_asset_loop_e2e.py` SSR 校验通过；对外生产部署待批准）。
16. ✅ 卸载联动：团队侧栏菜单、概览抽屉「移除」按钮及对话侧卸载工具（`chat_asset_uninstall.py`）均已接通 `uninstall_preview` 影响确认弹窗（精确展示目标数、自动化计划数、知识库文件数，有进行中目标时阻断卸载），确认移除后一并清理团队定义、知识库条目、目标／任务会话与本地源码；取消订阅／租期变化自动刷新安装与租期状态（真机与 E2E 验证通过）。
17. ✅ 团队依赖、原生工具、程序附件：发布端（`team_install.distribution_blocker` 与 `TeamPublicationBlocked`，源码与编译双阶段拦截）、导出端及云端 `app.verify_market_team_asset` 统一拒绝并以清晰中文说明原因；真机验证含本机工具成员的团队在发布页直接显示 `团队含随团队发布的本机工具（ffprobe），暂不能发布到市场。` 且隐藏无效重试按钮。重型第三方依赖／程序闭包分发留作后续按需特性。
18. ✅ 团队源码回读：核心接口 `POST /api/teams/t/<key>/read-source`（`team_source_sync.adopt`）与自建团队侧栏菜单「从源码同步」（`RunTeamsTeams.readSource`）均已接通，沿用团队编辑校验规则并保留计划、知识库与模型选择。

## P2：云端与质量
19. ✅ 大资产（16 MiB 压测）：`test_team_asset_loop_e2e.py` 实测满额 16 MiB 随包知识库（4 × 4 MiB 文件，序列化资产 JSON > 21.3 MiB）经 `api.creator_source_put_chunk`（1 MiB 分片上传）、`api.market_team`（`app.verify_market_team_asset` 逐项 SHA-256 校验）及 `api.market_team_delivery`（86+ 个 256 KiB 分片下载还原）全链路通过。
20. ✅ 云端资产逐个校验：`202612170001_market_team_validation.sql` 新增 `app.verify_market_team_asset` 并在 `api.market_team` 发布入口强制执行，逐个校验团队成员引用一致性、内部员工资产结构、头像路径与附件哈希、技能包 `SKILL.md` 及每个文件的大小／SHA-256／目录树摘要、随附知识库体积与哈希，拒绝本机路径头像、`native_tools` 与 `program_bundles`，通过完整性校验即直接 `approved` 上架；已在本地 PostgreSQL 17 与 `runteams_dev` 实库通过正反向校验。
21. ✅ 本地运行、官方云端资产存储与本地快照备份（对齐旧流水线与员工模式）：团队定义、目标与任务树（`teams/teams.sqlite3`）、工作区产出（`teams/workspace/`）与自动化计划完全在本地工作，`runteams-core` 独立运行并通过 `library_backup`（`teams/team_backup.py`）完成本地资料库快照备份、托管目录重定位与校验；`runteams-official` 提供云端资产包存储与账户购买／认领权益同步（换设备登录后侧栏自动列出已拥有的云端团队，一键下载安装到本地运行），并将团队数据库、工作区与发布记录（`team-market-listings`）纳入账户自动本地快照备份（`device_backup` / `device_maintenance`，恢复时自动暂停已启用计划）。
22. ✅ 测试补齐与可重复端到端脚本：新增 `runteams-official/tests/test_team_asset_loop_e2e.py`（在独立 PostgreSQL 17 实例上完整跑通全量迁移、创建、使用指南／快捷问题／头像、首次发布、双语译文、商店筛选、官网 SSR、分片下载安装、知识库与模板绑定、建目标完成、发 `1.0.1` 新版、原地更新、影响预览与卸载，以及 16 MiB 大包压测）、`test_team_market_validation_sql.py` 与 `runteams-core/tests/test_team_backup.py`；核心新增成员任务目录 POSIX 只读隔离、原地更新、源码回读、卸载影响与宿主租期校验测试；双仓团队相关 Python/Node 测试全部通过。（官方 `test_market_installations_frontend.py` 与 `test_web_handoff_rollout.py` 中另有若干与团队无关的旧文案断言差异，未动。）
23. ✅ 开发市场清理：早期遗留测试上架与本轮 P1 真机联测测试上架（`p1-acceptance-crew`、`p1-retest-crew`）均已在 `runteams_dev` 下架（当前在架测试团队数为 0）。
24. ✅ 本文件与 `team-collaboration-core.md`：已于 2026-12-17 同步 P0/P1/P2 全部闭环状态。

## 后续任务目标（2026-12-17 最终校准）

本清单所列的**新架构团队市场资产闭环（P0 1～8、P1 9～18、P2 19～24）已 100% 完成**，后续无需再在市场基础链路、审核队列或跨设备工作数据云同步上投入开发。接下来的任务目标收敛为以下三项：

1. **团队工作台剩余交互体验补齐**（详见 [team-collaboration-core.md](team-collaboration-core.md) 第十一节）：
   - 底部对话框流式显示负责人生成中的回复；
   - 模型 token 用量统计与预算提示（替代仅按轮次计预算）；
   - 待处理汇总、运行时修改验收标准、顶部标签页标题显示团队名、删除团队后已完成目标的归档访问入口，以及 [员工页剩余迁移与验收](employee-page-parity.md)。
2. **样板团队剧本化迁移与旧流水线代码退场**（详见 [team-collaboration-core.md](team-collaboration-core.md) 第十二节阶段 A、D）：
   - **阶段 A**：将现有内置样板流水线（全网数据采集、功能演示视频等）手工改写为剧本式新团队，并迁移 Claude SEO 团队资产；切换新建入口不再创建旧流水线。
   - **阶段 D**：确认无历史流水线依赖后，解除自动化、知识库、员工目录、官方发布／市场对 `pipelines/` 的耦合引用，按依赖顺序删除 `runteams_core/pipelines/` 与旧流水线看板前端。
3. **生产环境发版与按需扩展**：
   - 发版上线时同步执行 `runteams-official` 数据库迁移与公开官网 `web/site` 部署；
   - 带第三方 npm/PyPI 依赖、`native_tools` 或 `program_bundles` 的重型团队当前保持清晰拦截提示，仅在未来明确立项开放时再接入闭包构建分发。
