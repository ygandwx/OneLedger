/** Records whose changes are logged. `title` names a record in SQL, with @ standing for the row. */
export const AUDITED: Record<string, { label: string; title: string }> = {
  User: { label: "登录用户", title: "@.username" }, Entity: { label: "主体", title: "@.name" }, CompanyProfile: { label: "公司档案", title: "@.fullName" },
  Bank: { label: "银行", title: "@.name" }, Card: { label: "卡片与账户", title: "@.name" }, CardStatusLog: { label: "卡片状态记录", title: "(SELECT name FROM Card WHERE id = @.cardId)" },
  BalanceCheck: { label: "余额核对", title: "@.date || ' ' || (SELECT name FROM Card WHERE id = @.cardId)" },
  Website: { label: "网站", title: "@.name" }, Account: { label: "网站账号", title: "@.identifier" }, Binding: { label: "账号绑卡", title: "(SELECT identifier FROM Account WHERE id = @.accountId)" }, Category: { label: "收支分类", title: "@.name" },
  Expense: { label: "收支明细", title: "@.date || ' ' || COALESCE((SELECT name FROM Website WHERE id = @.websiteId), @.counterparty)" }, Transfer: { label: "转账记录", title: "@.date || ' ' || @.type" }, EntityLoan: { label: "公司间往来", title: "@.date || ' ' || @.type" }, ImportBatch: { label: "流水导入", title: "@.fileName" },
  RecurringItem: { label: "周期事项", title: "@.title" }, RecurringLog: { label: "周期事项历史", title: "(SELECT title FROM RecurringItem WHERE id = @.recurringId)" }, ComplianceSkip: { label: "不适用的合规事项", title: "@.key" },
  StoredFile: { label: "文件与发票", title: "@.title" }, FilePeriod: { label: "文件续期记录", title: "(SELECT title FROM StoredFile WHERE id = @.fileId)" },
  Customer: { label: "用户", title: "@.name" }, Resource: { label: "资源", title: "@.name" }, AbuseReport: { label: "滥用投诉", title: "@.address" },
  Lease: { label: "租用服务", title: "(SELECT name FROM Customer WHERE id = @.customerId)" }, LeaseLog: { label: "租用历史", title: "@.action" }, ResourceUse: { label: "租用的资源", title: "(SELECT name FROM Resource WHERE id = @.resourceId)" },
  Bill: { label: "客户账单", title: "@.number" }, BillPlan: { label: "循环账单", title: "(SELECT name FROM Customer WHERE id = @.customerId)" }, BillLine: { label: "账单明细", title: "@.description" }, Contract: { label: "合同", title: "@.title" }, ContractTemplate: { label: "合同模板", title: "@.name" },
  Domain: { label: "域名", title: "@.name" }, Certificate: { label: "证书", title: "@.host" },
  WhmcsSite: { label: "WHMCS 站点", title: "@.name" }, WhmcsGateway: { label: "WHMCS 支付方式", title: "@.name" },
  NotifyChannel: { label: "通知方式", title: "@.id" }, NotifyTemplate: { label: "通知模板", title: "@.subject" }, TelegramBot: { label: "Telegram 机器人", title: "@.name" }, OffsiteBackup: { label: "异地备份设置", title: "@.kind" }, Preference: { label: "偏好设置", title: "''" },
};
/** Left out on purpose: sign-ins, rates, notices and rows waiting for review change all the time and are not the person's records. */
export const NOT_AUDITED = ["Session", "LoginLimit", "ExchangeRate", "Notification", "NetworkCheck", "ImportRow", "WhmcsClient", "WhmcsInvoice", "WhmcsPayment", "StripeFee", "OffsiteUpload", "AuditLog"];
/** Bookkeeping of the program itself, such as when something was last checked. */
export const QUIET = new Set(["lastTotpStep", "checkedAt", "lastSentAt", "lastError", "lastErrorAt", "createdAt", "uploadedAt", "savedAt", "lastTriedAt", "lastSyncAt", "lastAt", "lastName", "lastSize", "digest", "table", "settings", "path", "User.id", "NotifyChannel.id", "NotifyTemplate.id", "Preference.id", "OffsiteBackup.id", "WhmcsSite.log"]);
/** Never copied into the log. It only says that they changed. */
export const SECRET = new Set(["passwordHash", "totpSecret", "secret", "passphrase", "accessKey", "stripeKey"]);
/** Histories are only ever added to, together with the change they describe, so new lines are not logged twice. */
export const HISTORIES = new Set(["CardStatusLog", "RecurringLog", "LeaseLog", "FilePeriod"]);
/** The currency an amount is in, as SQL. */
export const CURRENCY_OF: Record<string, string> = {
  "Expense.originalAmount": "@.originalCurrency", "Expense.bookedAmount": "@.bookedCurrency", "Expense.fee": "@.bookedCurrency", "Transfer.fromAmount": "@.fromCurrency", "Transfer.toAmount": "@.toCurrency", "Transfer.fee": "@.fromCurrency",
  "Card.creditLimit": "@.termsCurrency", "Card.annualFee": "@.termsCurrency", "StoredFile.taxAmount": "@.taxCurrency", "BillLine.unitPrice": "(SELECT currency FROM Bill WHERE id = @.billId)",
  "RecurringItem.amount": "@.currency", "Lease.amount": "@.currency", "Lease.deposit": "@.currency", "Domain.renewalPrice": "@.renewalCurrency", "LeaseLog.amount": "@.currency", "Contract.amount": "@.currency", "EntityLoan.amount": "@.currency", "BalanceCheck.amount": "@.currency",
};
/** Fields that name another record without a foreign key. */
export const REFERS: Record<string, string> = { "Card.replacementId": "Card", "StoredFile.currentFileId": "StoredFile", "FilePeriod.attachmentId": "StoredFile" };

const LABELS: Record<string, string> = {
  username: "用户名", passwordHash: "登录密码", totpSecret: "验证器密钥", type: "类型", name: "名称", currency: "币种", extraCurrencies: "其他币种", notes: "备注", archived: "已归档", entityId: "主体", fullName: "公司全称", jurisdiction: "注册地", state: "州",
  registrationNumber: "注册号", incorporationDate: "成立日期", registeredAddress: "注册地址", officeAddress: "办公地址", fiscalYearEnd: "财年结束日", directors: "董事", shareholders: "股东", secretaryCompany: "秘书公司或注册代理",
  bankId: "银行", issuer: "机构或平台", last4: "后四位", network: "网络", address: "地址", expiresOn: "到期日", status: "状态", replacementId: "替换为", accountNumber: "完整账号或卡号", region: "所在地区", accountHolder: "户名", bankName: "银行名称", swift: "SWIFT/BIC", bankAddress: "银行地址", fpsId: "FPS ID", termsCurrency: "额度币种", creditLimit: "信用额度", statementDay: "账单日", paymentDay: "还款日", annualFee: "年费", annualFeeDate: "年费日期", finalPaymentDue: "最后还款日",
  cardId: "支付账户", oldStatus: "原状态", newStatus: "新状态", changedAt: "变更时间", reason: "原因", effectiveOn: "生效日期", oldExpiresOn: "原到期日", newExpiresOn: "新到期日", url: "网址", websiteId: "网站", identifier: "账号", accountId: "网站账号", startDate: "开始日期", endDate: "结束日期",
  kind: "类别", date: "日期", walletId: "支付渠道", payerId: "付款主体", ownerId: "归属主体", originalAmount: "原币金额", originalCurrency: "原币币种", bookedAmount: "入账金额", bookedCurrency: "入账币种", fee: "手续费", counterparty: "收付款方", orderNumber: "订单号或流水号", categoryId: "分类", refundOfId: "退款对应的支出", recurringId: "周期事项", occurrenceDate: "所属周期", invoiceStatus: "发票状态", settled: "垫付已结清", rateOverride: "手动汇率", deleted: "已删除",
  fromCardId: "转出账户", toCardId: "转入账户", fromAmount: "转出金额", fromCurrency: "转出币种", toAmount: "转入金额", toCurrency: "转入币种", reference: "流水号", purpose: "往来用途", title: "标题", amount: "金额", frequency: "频率", intervalMonths: "间隔月数", anchorDay: "扣款日", nextDue: "下次日期", reminderDays: "提前提醒天数", autoGenerate: "自动生成", complianceKey: "合规事项", action: "操作", occurrence: "所属周期", serviceUntil: "服务截止",
  category: "分类", expenseId: "关联收支", contractId: "关联合同", resourceId: "关联资源", originalName: "文件名", size: "文件大小（字节）", mimeType: "文件类型", invoiceNumber: "发票号码", invoiceDate: "开票日期", taxAmount: "税额", taxCurrency: "税额币种", sellerName: "销售方", buyerName: "购买方", startsOn: "开始日期", endedOn: "结束日期", endReason: "结束原因", renewalOfId: "续期自", currentFileId: "当前文件", fileId: "文件", number: "编号", attachmentId: "附件", renewedOn: "续期日期",
  enabled: "启用", config: "设置", secret: "密钥或密码", passphrase: "备份口令", subject: "标题模板", body: "正文", item: "事项模板", botId: "机器人编号", chatId: "会话 ID", chat: "会话名称", baseCurrency: "基准货币", company: "公司", email: "邮箱", phone: "电话", wechat: "微信号", telegram: "Telegram", whatsapp: "WhatsApp",
  vlan: "VLAN", gateway: "网关", mac: "MAC", switchPort: "交换机端口", powerPort: "PDU 端口", bandwidth: "带宽", traffic: "流量", deposit: "押金", contractState: "合同是否已签", customerIps: "客户自带 IP", renewalPrice: "续费价格", renewalCurrency: "续费币种", loginAccount: "登录账号", cloudflareAccount: "Cloudflare 账号", agentExpiresOn: "注册代理到期日", ein: "EIN", arinOrg: "ARIN 组织", arinInfo: "ARIN 信息",
  asn: "ASN", location: "机房或地区", spec: "配置", supplier: "供应商", customerId: "用户", cycleMonths: "计费周期（月）", graceDays: "宽限天数", leaseId: "租用服务", releasedOn: "释放日期", closedByLease: "随退租释放", detail: "说明", ourName: "我方名称", ourNumber: "我方注册号", ourAddress: "我方地址", ourContact: "我方联系人", otherName: "对方名称", otherNumber: "对方注册号", otherAddress: "对方地址", otherContact: "对方联系人", signedOn: "签订日期", language: "语言",
  siteId: "WHMCS 站点", module: "支付方式", gatewayAs: "更正后的支付方式", feeAs: "更正后的手续费", stripeKey: "Stripe 密钥", stripeFees: "记录 Stripe 另外收取的费用", payDay: "每月付款日", leadDays: "提前生成天数", draft: "账单内容", planId: "循环账单", planDue: "所属付款日", actualCurrency: "实收币种", actualAmount: "实收金额", actualFee: "实际扣费", startOn: "同步起始日期", everyHours: "同步间隔（小时）", autoBook: "自动入账", feeItem: "账单里的手续费项目", feeFrom: "手续费计算方式", feeRate: "平台费率（%）", feeFixed: "每笔固定手续费", accessKey: "访问密钥",
  key: "合规事项", registrar: "注册商", problem: "检查结果", domainId: "域名", host: "主机名", port: "端口", receivedOn: "收到日期", reporter: "投诉方", handledOn: "处理日期", result: "处理结果", issuedOn: "开具日期", dueOn: "付款期限", payTo: "收款账户", taxName: "税种", taxRate: "税率", closedOn: "结清或作废日期", closeNote: "结清或作废说明", billId: "账单", position: "序号", description: "说明", quantity: "数量", unitPrice: "单价", fileName: "文件名", fromId: "付出方", toId: "收到方",
};
const OWN: Record<string, string> = { "WhmcsSite.identifier": "接口标识", "WhmcsSite.log": "同步日志", "WhmcsSite.secret": "接口密钥", "WhmcsGateway.cardId": "收款账户", "TelegramBot.username": "机器人用户名", "Certificate.issuer": "颁发机构", "Expense.kind": "收支", "OffsiteBackup.kind": "存储类型", "OffsiteBackup.secret": "存储密钥或密码", "ContractTemplate.body": "模板正文", "Contract.body": "合同正文", "Card.name": "昵称", "Transfer.reference": "流水号或链上哈希", "Contract.number": "合同编号", "Bill.number": "账单号", "FilePeriod.number": "期数", "Card.address": "钱包地址", "Resource.address": "IP 或地址", "Resource.purpose": "用途" };
export const fieldLabel = (model: string, field: string) => OWN[`${model}.${field}`] ?? LABELS[field] ?? "";
