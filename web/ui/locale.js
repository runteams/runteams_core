/* Desktop language foundation: device preference, keyed messages and opt-in DOM.
 * No requests, route changes, document reloads or translation of authored content.
 * The public website has its own independent language preference and catalogs. */
(() => {
 'use strict';
 const storageKey='runteams_language_preference',fallback='zh-CN';
 const valid=value=>['system','zh-CN','en'].includes(value);
 const catalogs=Object.create(null),listeners=new Set();
 const has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
 function loadPreference(){
  try{const value=localStorage.getItem(storageKey);if(valid(value))return value;}catch{}
  return valid(window.runteamsNativeLanguage)?window.runteamsNativeLanguage:'system';
 }
 function resolve(value){
  if(value!=='system')return value;
  for(const language of navigator.languages?.length?navigator.languages:[navigator.language||'']){
   if(/^zh(?:-|$)/i.test(language))return 'zh-CN';
   if(/^en(?:-|$)/i.test(language))return 'en';
  }
  return 'en';
 }
 let preference=loadPreference(),language=resolve(preference);
 function register(locale,messages){
  if(!['zh-CN','en'].includes(locale)||!messages||typeof messages!=='object'||Array.isArray(messages))throw new TypeError('Invalid locale catalog');
  const target=catalogs[locale]||(catalogs[locale]=Object.create(null));
  for(const [key,value]of Object.entries(messages)){if(typeof value!=='string')throw new TypeError('Locale messages must be strings');target[key]=value;}
  if(document.readyState!=='loading')apply(document);
 }
 function messageLocale(key){return has(catalogs[language]||{},key)?language:has(catalogs[fallback]||{},key)?fallback:null;}
 function t(key,parameters={},defaultText=key){
  const locale=messageLocale(key),value=locale?catalogs[locale][key]:defaultText;
  return String(value).replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g,(token,name)=>has(parameters,name)&&['string','number'].includes(typeof parameters[name])?String(parameters[name]):token);
 }
 // Known API messages are translated only when displayed. The original
 // response stays available to receipt checks, callers and diagnostics.
 const errorAliases={
  "invalidRequest": ["请求格式无效。", "请求格式不正确。", "Invalid request body", "Malformed JSON", "invalid_request"],
  "incompleteRequest": ["请求不完整。"],
  "requestLength": ["请求长度无效。"],
  "documentGone": ["文档不存在", "文档不存在。", "Document not found", "Document does not exist"],
  "taskGone": ["任务不存在", "任务不存在。", "Task not found"],
  "taskFilesGone": ["任务资料不存在"],
  "fileGone": ["文件不存在", "文件不存在。", "附件不存在", "附件不存在。", "Attachment not found", "File not found"],
  "employeeGone": ["员工不存在", "员工不存在。", "Employee not found"],
  "employeeVersionGone": ["员工冻结版本不存在", "岗位冻结员工版本不存在"],
  "positionEmployeeGone": ["岗位员工不存在"],
  "runGone": ["工作流运行不存在", "运行不存在", "Run not found", "Workflow run not found"],
  "chatGone": ["这段对话已不存在", "会话不存在", "对话不存在", "Chat not found", "Conversation not found"],
  "chatMessageGone": ["要编辑的消息已经不存在，请重新打开当前对话。"],
  "skillGone": ["技能已不存在，请保留当前文件并重新打开"],
  "listingGone": ["市场列表不存在", "Listing not found"],
  "channelGone": ["选用的运行渠道不存在或未启用"],
  "quota": ["Codex 当前额度不足，请稍后再试。"],
  "readTimeout": ["读取超时或已取消，请重试。"],
  "requestChanged": ["请求已更新。", "请求已更新，请重试。"],
  "operationUnknown": ["操作结果尚未确认，请重新读取后再试。"],
  "signIn": ["登录已失效，请重新登录", "登录已失效，请重新登录。", "登录已过期，请重新登录", "登录已过期，请重新登录。"],
  "localWork": ["本机工作暂时无法读取，请重试。"],
  "storageUnavailable": ["local_storage_unavailable"],
  "backupBusy": ["资料正在备份或恢复，请稍后重试。"],
  "localFiles": ["本机资料暂时无法读取或保存，请检查磁盘后重试。"],
  "libraryContinuationBusy": ["正在接续本机资料，请稍后重试。"],
  "continuationRequest": ["接续请求无效。"],
  "languageScope": ["Language preference scope changed"],
  "languageInvalid": ["Invalid communication language"],
  "seatQuote": ["席位报价请求无效。"],
  "seatCount": ["席位数量无效。"],
  "seatChange": ["席位变更请求无效。"],
  "billingDetails": ["付款资料请求无效。"],
  "billingOrder": ["付款请求包含不支持的字段。", "付款操作编号无效。"],
  "billingQuery": ["账单查询参数无效。"],
  "billingUnavailable": ["Supabase 账单服务尚未正确配置。", "Supabase 账单接口尚未部署完整。"],
  "billingCheck": ["支付服务或权益来源尚未就绪，请重新读取后核对。"],
  "billingLocal": ["本机付款恢复记录无法保存或读取。"],
  "billingRoute": ["订阅入口不存在。"],
  "waitingReplyGone": ["找不到等待回复的员工运行"],
  "approvalGone": ["找不到等待处理的审批岗位"],
  "resultSourceGone": ["找不到结果所属的工作，请从员工对话或智能体团队任务打开结果"],
  "insufficientCredit": ["钱包余额不足", "钱包余额不足。", "Insufficient wallet balance"],
  "permissionDenied": ["Permission denied", "权限不足。", "权限不足"],
  "accessDenied": ["Access denied", "访问被拒绝"],
  "backupFile": ["请选择ZIP备份文件。"],
  "backupSize": ["请选择不超过512MB的备份。"],
  "replyUnverified": ["回复状态未能确认，请重新打开对话。"],
  "workPageExpired": ["工作界面已失效，请重新打开。"],
  "workPageChanged": ["原工作使用的运行资源与当前版本不一致。"],
  "workActionUnverified": ["工作界面回执尚未确认，请重新核对。"],
  "reportAttachmentConflict": ["汇报已变化，请重新读取后再添加附件。"],
  "reportEditConflict": ["汇报已变化，请重新读取并合并最新内容后保存。"],
  "otherWindowSaved": ["另一窗口已保存原操作，请重新打开核对。"],
  "continuationOrigin": ["请从当前应用接续资料。"],
  "assetVerifyFailed": ["已下载资源未通过原目录核验，请在资源详情中检查。"],
  "reviewIncomplete": ["结果已有产出，但自动验收未完成"],
  "reviewUnconfirmed": ["结果已有产出，但暂时无法确认是否达到目标"],
  "pipelineChatStart": ["请从智能体团队交办或处理工作，岗位内部对话不能单独启动。"],
  "employeeSetupRequired": ["请先完成员工配置，再发送这项工作。"],
  "oldAttachmentGone": ["原消息中的附件已经不可用，请重新添加"],
  "messageRequired": ["请输入消息或添加附件"],
  "chatAccountChanged": ["登录状态已变化，请重新打开这段对话核对处理状态。"],
  "workFolderOpen": ["工作文件夹未能打开，请重试。"],
  "localFileGone": ["本地文件不存在或暂时无法显示，请确认文件仍在原位置。"],
  "channelOffline": ["渠道未连接", "模型渠道尚未连接"],
  "modelCatalog": ["模型目录暂时无法读取，请重试。"],
  "skillList": ["技能列表暂时无法读取"],
  "skillListChanged": ["技能列表已更新，请重新读取"],
  "sourceListPartial": ["源码目录未完整读取，请在原资源入口核对。"],
  "sourcePackageInvalid": ["源码包未通过检查，请修正后重新选择。"],
  "sourcePackageRead": ["源码包无法读取，请检查文件格式。"],
  "polishFailed": ["润色失败，尚未创建。请重试或勾选原文。"],
  "automationFile": ["本机自动化暂时无法读取或保存，请核对原操作。"],
  "documentNewer": ["文档已被更新。请先导出本页修改，再重新打开核对，避免覆盖他人的内容。"],
  "employeeSource": ["部分员工源码需要修正。"],
  "mcpResourceMissing": ["此安装缺少可用的 MCP 运行资源。"],
  "taskConfigChanged": ["任务或配置已更新，请重新读取后核对。"],
  "restoreIncomplete": ["恢复未完成，原资料已保留。"],
  "diskFull": ["本机存储空间不足，暂时无法读取资料。请释放磁盘空间后重试。"],
  "diskAccess": ["暂时无法读取本机资料。请检查磁盘空间和文件访问权限后重试。"],
  "databaseBusy": ["本机数据库正忙，请稍后重新读取。"],
  "workPageRequest": ["工作界面请求无效。"],
  "adminParse": ["只有管理员可以查看 JD 解析任务"],
  "transferTooLarge": ["接续请求过大。"],
  "transferFormat": ["接续请求需要JSON。"],
  "assetService": ["Supabase 资产服务尚未正确配置。"],
  "structuredRequest": ["此入口需要结构化请求。"],
  "assetLocalRead": ["资产内容或本机存储无法读取，请核对后重试。"],
  "accountChanged": ["账号已改变，请重新读取。"],
  "publishDetails": ["暂时无法填写市场资料。"],
  "publishConfirm": ["请在「发布到市场」确认提交。"],
  "publishPending": ["发布结果尚未确认，请核对原发布结果。"],
  "publishTargetChanged": ["发布目标或账户数据已变化，请核对原请求和作品版本。"],
  "publishFailed": ["市场发布服务未能完成请求。"],
  "publishCheck": ["发布服务未能完成核对，请检查连接和作品权限。"],
  "sourceBuilding": ["这份源码正在构建，请先核对当前结果。"],
  "sourceFileFailed": ["源码读写未完成，请保留原文件后重试。"],
  "sourceOpenHere": ["请在当前应用中打开本机源码。"],
  "assetInstallFirst": ["这份资产尚未安装，请先取得完整资产。"],
  "assetAutomation": ["暂时无法读取或保存自动化模板，请核对原操作。"],
  "extensionImporting": ["导入正在进行，请稍后重新读取清单。"],
  "deviceSignIn": ["请登录后查看电脑记录。"],
  "deviceScope": ["账户或工作区已变化，请重新读取电脑记录。"],
  "deviceUnconfirmed": ["电脑身份或记录无法确认，请重新读取。"],
  "deviceIdentity": ["本机电脑身份暂时无法读取。"],
  "messageGone": ["要编辑的消息已经不存在"],
  "mobilePairingOrigin": ["请从本机的设备设置连接手机。"],
  "relayUnavailable": ["暂时无法连接中转服务，请重试。"],
  "employeeCollectionOrigin": ["请在当前应用的配置中选择数据。"],
  "employeeCollectionRead": ["数据暂时无法读取，请保留输入后重试。"],
  "employeeConfigOrigin": ["请在当前应用中配置员工。"],
  "employeeConfigVerify": ["员工配置暂时无法核对，请重新打开。"],
  "employeeConfigRead": ["员工配置暂时无法读取，请保留输入重试。"],
  "employeeResources": ["部分员工资源需要在原工程中修正。"],
  "desktopAppOnly": ["请在当前应用中操作。"],
  "assetAccessCheck": ["请核对当前账户、资产版本与启用状态。"],
  "workActionPending": ["操作未获确认，请重新打开当前工作核对。"],
  "workAuthorization": ["工作授权暂时无法核对，请保留原工作。"],
  "marketService": ["Supabase 市场服务尚未正确配置。"],
  "marketJournal": ["本机市场恢复记录无法保存或读取。"],
  "messageCenterOrigin": ["请从当前应用打开消息中心。"],
  "messageCenterInput": ["消息请求格式无效。", "消息请求无效。"],
  "messageCenterAccount": ["登录已变化，请重新打开消息中心。"],
  "messageCenterPending": ["消息操作尚未确认，请检查原消息。"],
  "organizationService": ["Supabase 组织服务尚未正确配置。"],
  "organizationJournal": ["本机组织操作记录无法保存或读取。"],
  "unsupportedDocumentOperation": ["不支持的文档资料操作。", "不支持的文档操作。"],
  "documentFormatChanged": ["请使用当前文档格式保存。"],
  "sheetReadOnly": ["这份表格无法编辑。"],
  "sheetChanged": ["表格已更新，请重新打开后核对。"],
  "documentVersion": ["文档版本标识无效。"],
  "documentListChanged": ["文档已不存在，请刷新文档列表。"],
  "documentExportRange": ["文档导出范围无效。"],
  "deliveryRequestInvalid": ["显示交付文件的请求无效。", "交付物缩略图请求无效。", "工单交付下载请求无效。"],
  "reportPathRelative": ["请提供工作文件的相对路径。"],
  "reportOutputFolder": ["请选择当前工作 output 文件夹中的文件。"],
  "reportRegularFile": ["请选择普通文件。"],
  "reportMarkdownRequired": ["当前工作没有文件入口，请直接提交 Markdown 正文。"],
  "reportOneInput": ["请在文件路径与正文之间选择一项。"],
  "reportNewRequired": ["请为本次工作新建汇报，原测试格式不再支持更新。"],
  "reportSaveBeforeAttachment": ["请在当前智能体团队工作中先保存工作汇报，再添加附件。"],
  "reportExisting": ["原汇报或同标识文档已存在；请读取原文档，已删除时先恢复。"],
  "reportSaveUnconfirmed": ["保存的工作成果未能完整读回，请核对原文档。"],
  "reportPermission": ["当前账户不能保存这份汇报。"],
  "reportEmployeeChat": ["请在已绑定员工的工作对话中维护汇报。", "请在已绑定的员工对话提交本次成果正文。"],
  "employeeWorkChatRequired": ["请进入员工工作对话。"],
  "originalWorkMissing": ["原工作请求不存在。", "原智能体团队工作不存在。"],
  "reportHandoffPending": ["岗位结果已经提交，汇报版本已固定；请先完成本次交接。"],
  "teamSettingsInvalid": ["智能体团队设置请求无效。"],
  "teamReadInvalid": ["智能体团队控制读取参数无效。"],
  "teamActionUnsupported": ["不支持的智能体团队工作操作。"],
  "workPageReadInvalid": ["界面读取请求无效。"],
  "teamWorkspaceInvalid": ["智能体团队工作区请求无效。"],
  "roleModelInvalid": ["岗位模型设置请求无效。"],
  "resumeNeedsOutput": ["原任务没有可核对的已验收记录或交付目标配置，无法沿原卡续跑。"],
  "chooseOriginalDeliveryGoal": ["请选择原任务已配置的交付目标。"],
  "goalResultsReady": ["已有新目标需要的验收成果，无需指定续跑岗位。"],
  "deliveryAlreadyComplete": ["原任务已经完成这个交付目标，无需重新运行。"],
  "deliveryPathUnavailable": ["原任务没有通往这个交付目标且能保留验收成果的交接路径。"],
  "resumeMultipleRoles": ["这个目标可从多个岗位续跑，请先让用户选择起点。"],
  "handoffNotReady": ["岗位程序宿主尚未就绪，不能确认交接。"],
  "reviewOriginalWork": ["请先核对原岗位的执行结果。", "请先核对原任务的执行记录，再继续。"],
  "taskChanged": ["任务状态已变化，请刷新后查看当前进度。", "任务已变化，请刷新后重试。"],
  "taskAlreadyEnded": ["任务已结束或状态已变化。"],
  "taskPausePending": ["请等待原任务暂停后再继续。"],
  "reviewOrAnswer": ["请选择处理人工决定、回答问题或核对原工作。"],
  "recoverOriginalAction": ["请沿原工作操作编号恢复。"],
  "taskInputInvalid": ["任务输入格式无效。"],
  "appleTeamIdInvalid": ["请输入有效的 Apple Team ID。"],
  "confirmReviewed": ["请确认是否已核对原结果。"],
  "decisionInvalid": ["请填写有效的决定或回答。", "请选择一项或填写自己的回答。"],
  "workspaceNoLongerNeeded": ["当前步骤已不需要填写工作区。"],
  "workOtherTeam": ["工作不属于这个智能体团队。"],
  "workMoved": ["工作已流转，请查看当前进度。"],
  "workNotStoppedOrPaused": ["原岗位尚未停止或智能体团队已暂停，请先核对运行状态。"],
  "resumeOriginalChat": ["请通过原智能体团队对话继续已结单任务。"],
  "requestContentConflict": ["原操作编号已用于其他内容。"],
  "waitForPreviousRun": ["原岗位仍在执行，请等待收尾，不会并发恢复。"],
  "waitForStopVerification": ["原执行尚未确认停止，请等待系统核对，不会并发恢复。", "原工作仍在执行，请等待执行器确认停止。"],
  "teamPausedOrBusy": ["智能体团队已暂停或原岗位尚未收尾。"],
  "retryAfterReview": ["请先核对原执行及外部结果，再从当前岗位重试。"],
  "blockedRoleRequired": ["只能为已确认阻塞的岗位补充继续指示。"],
  "approvalUnavailable": ["当前工作没有可补充选项的原审批环节。"],
  "approvalPathMissing": ["该决定没有配置流转连线，请先核对智能体团队。"],
  "mobileSigningNotNeeded": ["当前岗位没有待补齐的真机签名配置。"],
  "saveTeamIdFirst": ["请先保存 Apple Team ID，再继续验证真机签名。"],
  "verifyReplyBeforeResend": ["只有已确认的问题等待才能接续回答；未知发送不能重发。"],
  "finishSigningFirst": ["请先完成真机签名配置，再使用签名验证入口继续。"],
  "feedbackOrReview": ["当前阻塞已附有反馈选项，或原执行尚未确认。"],
  "feedbackRequired": ["请选择一项，并按该选项的要求填写信息。"],
  "feedbackOptionGone": ["所选选项已失效，请重新查看当前问题。"],
  "configurationRequired": ["请填写本次必需的配置，再继续。"],
  "completeTaskConfiguration": ["请先补充信息或更新任务配置，再继续。"],
  "taskInputRecovery": ["当前工作没有可补齐的已确认任务输入；未知发送不能重发。"],
  "taskInputOnly": ["只能补齐已声明的用户任务输入，不能改写员工产出或资料授权。"],
  "completedTaskNoRerun": ["已结束的工作不重新运行。"],
  "rolePreparationChanged": ["岗位准备现场已变化，请重新核对。"],
  "taskNumberInvalid": ["无效的任务编号。"],
  "mobileDocumentInput": ["文档请求格式无效。"],
  "mobileAvatarInput": ["头像请求格式无效。"],
  "mobileViewOnly": ["这台手机只可查看任务。"],
  "mobileAppRequest": ["应用连接请求无效。"],
  "mobileAssistanceRequest": ["协助请求无效。"],
  "mobileChatUnavailable": ["电脑的对话暂时不可用，请稍后重试。"],
  "mobileTaskAction": ["任务操作格式无效。"],
  "uploadFiveMB": ["请选择不超过 5 MB 的图片。"],
  "marketCopyRequest": ["市场文案请求无效。"],
  "marketPublishRequest": ["市场发布参数无效。"],
  "publishVersionRequest": ["发布版本参数无效。"],
  "assetProjectVersion": ["请指定保存素材的工程版本。"],
  "employeeTrashed": ["这名员工已移到垃圾箱，请先恢复。"],
  "employeeUninstalled": ["此员工已卸载，请在市场重新安装。"],
  "employeeOriginalPackageUnavailable": ["原员工运行包引用无效。"],
  "documentSaveFailed": ["保存失败，请重试。"],
  "documentChangedReopen": ["文档已变化，请重新打开后核对。"],
  "documentSavePending": ["尚未确认保存结果，请重试确认。"],
  "documentExportIncomplete": ["导出内容不完整。"],
  "documentExportTooLarge": ["导出内容过大，请单独下载附件。"],
  "documentResourceFailed": ["操作未完成，请重试。"],
  "credentialWorkMissing": ["任务凭据所属工作不存在。"],
  "credentialWorkChanged": ["任务凭据所属工作已变化。"],
  "credentialAccessDenied": ["当前岗位未获准使用此任务凭据。"],
  "projectCredentialRequired": ["请先填写本任务的项目配置和凭据。"],
  "projectCredentialChanged": ["本任务的项目或凭据已变化。"],
  "taskConfigurationInvalid": ["任务配置格式无效。", "任务配置保存编号无效。"],
  "taskConfigurationLocked": ["当前任务不能修改配置。", "当前任务正在执行、等待结果核对或已经结束，不能修改配置。"],
  "taskConfigurationReload": ["请重新读取任务配置。"],
  "credentialNotRequested": ["本任务未声明此凭据。"],
  "taskConfigurationRequestConflict": ["原保存编号已用于其他任务配置。"],
  "taskConfigurationMissing": ["这项任务没有声明任务配置。"],
  "roleConfigurationOnly": ["只能修改当前岗位可填写的任务配置。"],
  "deliveryImageInvalid": ["成果文件中的图片格式无法打开。"],
  "deliveryConfigurationInvalid": ["交付物配置无效。"],
  "deliveryConfigurationRequired": ["所有期望交付选项都必须配置交付物。"],
  "deliveryGoalHasNoFiles": ["这项期望交付没有配置交付物。"],
  "deliveryNeedsSharedResult": ["交付物只能引用员工的公开交接结果。"],
  "deliveryRunUnconfirmed": ["交付文件关联的执行记录无法核对。"],
  "reportDifferentTeam": ["任务汇报不属于这个智能体团队。"],
  "reportOwnershipUnconfirmed": ["任务汇报文档归属未能确认。"],
  "reportReadUnavailable": ["原任务汇报无法读取。"],
  "reportRemoved": ["任务报告已移除。"],
  "reportRevisionRequired": ["请提供当前交付文档版本和有效的成果正文。"],
  "deliveryApprovalRequired": ["只能修订已完成并已验收的任务交付正文。"],
  "deliveryEditConflict": ["交付文档已更新，请重新读取后再保存。"],
  "reportChangedReopen": ["任务报告已变化，请重新打开。"],
  "teamVersionUnavailable": ["无法读取这项工作的原智能体团队版本。"],
  "teamVersionChanged": ["原工作与智能体团队版本不一致。"],
  "teamPausedNewWork": ["智能体团队已暂停，不能开始新工作。"],
  "teamSourceChanged": ["智能体团队源码已有更新，请重新核对要应用的版本。", "源码在准备期间已有更新，请核对原版本。"],
  "teamSourceMissing": ["智能体团队源码入口已不存在。"],
  "teamNeedsRole": ["智能体团队至少需要一个员工岗位。"],
  "teamRoleBeforeUpdate": ["请先为智能体团队添加岗位，再应用运行版本。"],
  "teamPreparing": ["智能体团队运行包正在准备，请沿原操作核对。"],
  "teamPauseUnconfirmed": ["员工程序宿主尚未就绪，不能确认已安全暂停。"],
  "teamControlInvalid": ["智能体团队控制参数无效。", "原操作编号或运行版本无效。"],
  "teamVersionRequired": ["请选择暂停、应用更新或启动；更新必须指定已保存源码版本。"],
  "teamUpdateRecheck": ["请先重新检查这次更新对在途工作的影响。", "在途工作已变化，请重新检查更新影响并确认。"],
  "teamControlConflict": ["原操作编号已用于其他控制内容。"],
  "teamStopBeforeUpdate": ["请先暂停智能体团队，并等待岗位执行确实结束后再更新或启动。"],
  "teamStateChanged": ["智能体团队运行状态已变化，请重新核对。"],
  "teamKeptPaused": ["岗位执行尚未确认停止，智能体团队继续保持暂停。"],
  "teamAppliedVersionChanged": ["智能体团队应用版本已变化，请核对原操作。"],
  "teamDifferentProject": ["智能体团队不属于当前源码工程。"],
  "teamEmployeeMismatch": ["员工不属于所选智能体团队版本。"],
  "employeeRuntimePreparing": ["员工运行包正在准备，请沿原操作稍后核对。"],
  "taskNameInvalid": ["请填写有效的工作名称。"],
  "taskStartRoleInvalid": ["请选择有效的开始岗位。", "新工作必须选择智能体团队中实际存在的岗位。"],
  "workRequestConflict": ["原操作编号已用于其他工作内容。"],
  "workStatusChanged": ["工作状态已变化，请核对原工作。"],
  "workAlreadySent": ["原工作已发送或仍在运行，请先核对原结果，不会重复发送。"],
  "personalTeamRequired": ["请在个人本机工作区运行智能体团队。"],
  "taskTeamSourceChanged": ["智能体团队源码已有更新，请重新核对本次工作。"],
  "originalRoleUnavailable": ["原工作岗位不存在或已改为人工决定，不能自动丢弃或改派。"],
  "teamPositionChanged": ["智能体团队岗位已改变，请重新打开配置。"],
  "teamEmployeeConfigurationInvalid": ["智能体团队员工配置请求无效。"],
  "teamEmployeeOriginalMissing": ["员工源码入口已不存在，请在原工程中核对。"],
  "rentedSourceReadOnly": ["租用资产只可配置使用，不能修改或恢复源码。"],
  "teamSettingsSaveInvalid": ["智能体团队保存参数无效。", "智能体团队配置请求无效。"],
  "teamSettingsSavePending": ["请沿原保存操作核对。"],
  "teamMembersRequired": ["请先在团队中添加成员，再为成员安排岗位。"],
  "employeeVersionUnavailable": ["所选员工版本已不可用，请重新选择。"],
  "originalTeamSaveInvalid": ["原保存请求无效。"],
  "employeeOutsideTeam": ["这名员工不属于智能体团队岗位。"],
  "recordsNeededForChart": ["表格或图表需要记录列表。"],
  "documentEmpty": ["文档内容不能为空。", "文档内容不能为空"],
  "documentTitleLength": ["请填写文档名称，最多200个字。"],
  "loadDocumentFirst": ["请先读取当前文档再保存。"],
  "reportFromTask": ["任务汇报只能由任务记录生成。"],
  "updateReportFromTask": ["任务汇报只能由任务记录更新。"],
  "documentNeedsNewFormat": ["这份内容不是当前文档格式，请新建文档。", "请新建文档，原测试格式不再支持编辑。"],
  "documentRestoreConflict": ["文档已被更新，请重新读取版本后再恢复。", "文档当前版本已变化，请核对后再恢复。"],
  "documentContentInvalid": ["文档内容格式无效。", "文档数据无效。", "文档正文无效。"],
  "documentContentTooLarge": ["文档内容超过2 MB。", "内容超过 2 MB，请在电脑上直接编辑原文件", "修订内容超过 2 MB，请在电脑上直接编辑原文件"],
  "documentDataSnapshotInvalid": ["文档数据快照无效。"],
  "documentReferenceInvalid": ["文档引用无效。"],
  "documentDepth": ["文档内容层级过深。", "文档层级过深。"],
  "documentLinkInvalid": ["文档链接无效。"],
  "documentBlockInvalid": ["文档内容块无效。", "文档内容块标识无效。"],
  "documentBlockUnsupported": ["不支持的文档内容块。"],
  "documentMoveInvalid": ["文档移动操作标识无效。"],
  "documentsToMoveRequired": ["请选择要移动的文档。"],
  "documentMoveChanged": ["此移动操作已用于其他文档或目标文件夹。"],
  "personalDocumentRequired": ["请在个人工作区打开本机文档。"],
  "documentFileUnavailable": ["文档文件不可用", "文档内容无法读取"],
  "documentEditFromChat": ["只有对话创建的文档可以通过此动作更新"],
  "documentVisualRequiresEditor": ["文档含有可视化编辑内容，请读取完整结构后通过新版文档接口保存。"],
  "documentTrashedOrMissing": ["文档不存在或已经在垃圾箱里"],
  "documentAttachmentCannotRestore": ["原文档已永久删除，无法恢复附件。"],
  "restoreDocumentFirst": ["请先从垃圾箱恢复原文档。"],
  "documentNotInTrash": ["垃圾箱中没有这份文档"],
  "trashDocumentFirst": ["请先将整份文档移入垃圾箱"],
  "evidenceAttachmentReadOnly": ["证据与交付附件只读，不能当作文档修订"],
  "openFileInAnotherApp": ["这类文件不能在产品内编辑，请用系统应用打开"],
  "documentPreviousRevisionUnreadable": ["原修订的内容校验无法通过，请核对文档文件。"],
  "documentSortInvalid": ["文档排序无效"],
  "documentPageExpired": ["文档分页位置无效"],
  "publishAssetChanged": ["资产已修改，请重新准备发布。", "资产已修改，请重新打开发布页。"],
  "publicationReadPreviousFailed": ["暂时无法核对上个市场版本。"],
  "publicationKeepSlug": ["请沿用该资产的市场标识。"],
  "publicationInputInvalid": ["发布参数无效。", "头像发布参数无效。", "发布编号无效。", "市场发布编号无效。"],
  "publicationPermissionDetails": ["请确认发布权限与市场资料。"],
  "publicationReviewDetails": ["请核对市场名称、简介和详细介绍。"],
  "publicationSlugInvalid": ["市场资产标识无效。"],
  "publicationPriceInvalid": ["市场定价无效。"],
  "publicationUpdateExisting": ["请给原市场资产发布新版。"],
  "publicationContextChanged": ["账户或发布请求已变化，请重新打开发布窗口。"],
  "publicationTargetInvalid": ["发布目标无效。"],
  "publicationMaterialsUnavailable": ["当前市场服务还未启用素材发布。", "市场发布服务尚未启用发布包接收。"],
  "publicationVersionChanged": ["资产内容或市场版本已变化，请重新打开发布窗口核对。", "市场版本已更新，请重新打开发布窗口核对。"],
  "publicationRequestMismatch": ["原发布请求绑定另一份市场资料。"],
  "publicationReleasedVersionChanged": ["正式版本已变化，请重新打开发布窗口核对。"],
  "publicationReviewIncluded": ["请重新打开发布窗口，核对已保存的随附清单。"],
  "publicationSourceVersionChanged": ["待发布的源码版本已变化，请重新打开发布窗口。"],
  "publicationServiceUnavailable": ["市场发布服务暂不可用。"],
  "publicationPublishedMismatch": ["正式版本与待发布的资产不一致。"],
  "publicationAssetMissing": ["这份工程不包含要发布的资产。"],
  "publicationPrepareFirst": ["请在本轮先准备并核对要发布的内容。"],
  "publicationPriorEmployeeUnavailable": ["暂时无法核对这名员工的上次市场发布记录。"],
  "employeeIdentityInvalid": ["员工身份关联无效。", "员工关联类型无效。"],
  "employeeSourceLinkInvalid": ["员工关联源码入口无效。"],
  "employeeDifferentSourceOwner": ["员工关联不属于当前源码账户。"],
  "employeeLinkedToAnotherAsset": ["员工已经关联另一份资产。"],
  "agentStillWorking": ["Agent 仍在处理，请稍后恢复。"],
  "creatorSourceUpdated": ["源码已更新，请先核对最新版本。"],
  "creatorSourceRecoveryPending": ["源码文件仍在变化，恢复内容已保留，请稍后核对。"],
  "creatorConversationOtherEmployee": ["新对话请求已绑定另一名员工。"],
  "creatorConversationMissing": ["这段对话已移除，请重新发起新对话。"],
  "creatorAccountChanged": ["账户已变化，请重新打开作品文件。"],
  "creatorSourceImportPersonal": ["请切换到个人空间，再导入本机源码。"],
  "creatorChooseSaveFile": ["请选择要保存的文件。"],
  "creatorEmployeeDifferentProject": ["员工不属于当前工程。", "这份员工不属于当前工程。"],
  "creatorCredentialsInvalid": ["凭据配置参数无效。"],
  "creatorSettingsSaveInvalid": ["配置保存参数无效。"],
  "creatorResourceOwnerRequired": ["请选择要添加素材的员工或智能体团队。"],
  "creatorResourceOwnerDifferentProject": ["只能为本工程中的员工或智能体团队添加素材。", "请选择当前工程中的员工或智能体团队。"],
  "creatorPersonalKnowledgeRequired": ["请在个人工作区选择知识库资料。"],
  "publishChooseAutomation": ["请选择要发布的自动化。"],
  "publishAutomationChanged": ["自动化配置已修改，请重新打开发布页。"],
  "chooseAutomationAgain": ["自动化已变化，请重新选择。"],
  "publishAutomationPrivateFollowup": ["依赖个人跟进对象的自动化无法加入资产。"],
  "onboardingAppReferenceInvalid": ["引导必须引用唯一且已声明的应用需求。"],
  "onboardingQuestionsInvalid": ["引导问题必须引用唯一且可填写的配置字段。"],
  "publicationReviewChannelUnavailable": ["没有可用的发布审查模型。"],
  "publicationReviewChannelUnsupported": ["当前模型渠道不支持发布审查。"],
  "employeeSourceChanged": ["员工源码入口已变化。"],
  "employeeSettingsOperationInvalid": ["配置保存编号无效。"],
  "employeeSettingsOriginalMismatch": ["保存回执不属于这名员工。"],
  "fileSelectionCanceled": ["文件选择已取消"],
  "fileSelectionTimedOut": ["文件选择已超时，请重试"],
  "filePickerUnavailable": ["无法打开系统文件选择器", "无法打开系统选择器。"],
  "desktopFilePickerRequired": ["请在桌面端选择位置。"],
  "filePickerPathUnavailable": ["无法从系统选择器读取位置。"],
  "visualizationDataTooLarge": ["展示数据超过容量，请缩小范围。"],
  "visualizationInvalidConfiguration": ["可视化的组件、字段或数据绑定无效，请核对 runteams-view v2 格式。"],
  "employeeAvatarRequired": ["请选择图片或使用包内头像。"],
  "employeeProfileRequestInvalid": ["员工资料保存参数无效。"],
  "employeeAssetIdentityInvalid": ["员工资源身份无效，请在原工程中修正。", "员工工程入口无效，请在原工程中修正。"],
  "publishOriginalAccountRequired": ["请在原个人账户中核对发布结果。", "账户或服务已变化，请回到原账户核对发布结果。", "请在原账户查看发布状态。"],
  "publishCheckOriginal": ["这份请求需要核对原发布结果。"],
  "avatarGeneratorUnavailable": ["头像生成暂不可用，请稍后重试或选择图片。", "头像生成未完成，请重试或选择图片。"],
  "includedResourcesRequired": ["请选择要随资产发布的内容。"],
  "includedAutomationReview": ["请重新核对自动化配置。", "请选择有效的自动化配置。"],
 };
 const errorKeys=new Map(Object.entries(errorAliases).flatMap(([key,aliases])=>
  aliases.map(alias=>[alias,'serviceError.'+key])));
 function errorKey(message){return errorKeys.get(message)||'';}
 function errorText(message){const key=errorKey(message);return key?t(key,{},message):message;}
 const targets={'data-app-i18n':null,'data-app-i18n-title':'title','data-app-i18n-alt':'alt','data-app-i18n-aria-label':'aria-label','data-app-i18n-aria-description':'aria-description','data-app-i18n-aria-valuetext':'aria-valuetext','data-app-i18n-placeholder':'placeholder','data-app-i18n-data-placeholder':'data-placeholder'};
 const selector=Object.keys(targets).map(key=>'['+key+']').join(',');
 function apply(root){
  if(!root)return;
  const nodes=[...(root.matches?.(selector)?[root]:[]),...(root.querySelectorAll?.(selector)||[])];
  for(const node of nodes){
   if(node.closest('[translate="no"],[data-app-i18n-ignore]'))continue;
   let parameters={};
   try{const value=JSON.parse(node.getAttribute('data-app-i18n-vars')||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))parameters=value;}catch{}
   for(const [marker,attribute]of Object.entries(targets)){
    const key=node.getAttribute(marker);if(!key||!messageLocale(key))continue;
    const value=t(key,parameters);
    if(attribute){if(node.getAttribute(attribute)!==value)node.setAttribute(attribute,value);}
    else if(!node.matches('input,textarea,[contenteditable]')){
     // Text-only opt-in labels: replacing a label never replaces a control or
     // its event handlers. Never put this marker on a mixed-content container.
     if(node.textContent!==value)node.textContent=value;
     node.lang=messageLocale(key);
    }
   }
  }
 }
 function reflectLanguage(){
  document.documentElement.lang=language;
  document.documentElement.dataset.appLanguage=language;
  document.documentElement.dataset.appLanguagePreference=preference;
 }
 function publish(previous,source){
  reflectLanguage();
  apply(document);
  const detail=Object.freeze({preference,language,previousLanguage:previous,source});
  for(const listener of listeners)try{listener(detail);}catch(error){console.error('Language listener failed',error);}
  window.dispatchEvent(new CustomEvent('runteams:languagechange',{detail}));
 }
 function storePreference(value,source){
  if(!valid(value))throw new RangeError('Unsupported language preference');
  let persisted=true;try{localStorage.setItem(storageKey,value);persisted=localStorage.getItem(storageKey)===value;}catch{persisted=false;}
  const previous=language;preference=value;language=resolve(value);publish(previous,source);
  return persisted;
 }
 function setPreference(value){
  const persisted=storePreference(value,'selection');
  const nativeStorage=window.webkit?.messageHandlers?.runteamsLanguage;
  const save=nativeStorage?choice=>nativeStorage.postMessage(choice):window.RunTeamsLocalDesktop?.saveLanguage;
  const nativeSave=save?Promise.resolve().then(()=>save(value)).then(result=>result===true,()=>false):null;
  return Object.freeze({preference,language,persisted,...(nativeSave?{nativeSave}:{})});
 }
 function sync(source){const previous=language;preference=loadPreference();language=resolve(preference);publish(previous,source);}
 const api={storageKey,fallback,t,register,apply,messageLocale,errorKey,errorText,setPreference,restorePreference:value=>storePreference(value,'native'),
  get preference(){return preference;},get language(){return language;},
  onChange(listener){if(typeof listener!=='function')throw new TypeError('Expected a language listener');listeners.add(listener);return()=>listeners.delete(listener);},
  formatNumber(value,options){return new Intl.NumberFormat(language,options).format(value);},
  formatDate(value,options){return new Intl.DateTimeFormat(language,options).format(value);}
 };
 window.RunTeamsLocale=Object.freeze(api);
 for(const [locale,messages]of Object.entries(globalThis.RUNTEAMS_LOCALES||{}))register(locale,messages);
 reflectLanguage();
 // Localize the document title before the desktop host exposes its web area.
 apply(document.head);
 window.addEventListener('storage',event=>{if(event.key===storageKey||event.key===null)sync('storage');});
 window.addEventListener('languagechange',()=>{if(preference==='system'){const previous=language;language=resolve(preference);publish(previous,'system');}});
 function start(){
  apply(document);
  const observer=new MutationObserver(records=>{
   for(const record of records)if(record.type==='attributes')apply(record.target);else for(const node of record.addedNodes)if(node.nodeType===1)apply(node);
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:[...Object.keys(targets),'data-app-i18n-vars']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
