/** What a table can hold, and the column titles each field goes by. The first title found wins; `many` joins several columns. */
export const TABLE_KINDS = { server: "服务器和租用", network: "IP 地址和租用", domain: "域名", company: "公司档案", customer: "用户" } as const;
export type TableKind = keyof typeof TABLE_KINDS;
type Field = { key: string; label: string; names: string[]; many?: boolean };

const entity: Field = { key: "entity", label: "所属主体", names: ["所属主体", "主体", "公司", "公司名", "公司名称", "归属"] };
const lease: Field[] = [
  { key: "state", label: "状态", names: ["状态", "租用状态"] },
  { key: "cycle", label: "付款周期", names: ["付款周期", "续费周期", "周期", "计费周期"] },
  { key: "amount", label: "每期金额", names: ["费用", "价格", "每期金额", "金额", "租金", "月租"] },
  { key: "deposit", label: "押金", names: ["押金", "保证金"] },
  { key: "expiresOn", label: "到期日期", names: ["到期日", "到期日期", "到期时间", "到期"] },
  { key: "contractState", label: "合同", names: ["合同签署", "合同", "合同状态", "是否签合同"] },
  { key: "email", label: "用户邮箱", names: ["用户邮箱", "邮箱", "客户邮箱", "email"] },
  { key: "telegram", label: "用户 Telegram", names: ["用户tg", "tg", "telegram", "用户telegram"] },
  { key: "customer", label: "用户名称", names: ["用户", "用户名称", "租用用户", "客户", "客户名称"] },
];
export const TABLE_FIELDS: Record<TableKind, Field[]> = {
  server: [
    { key: "name", label: "名称", names: ["名称", "服务器", "服务器名称", "主机名"] },
    { key: "mac", label: "MAC 地址", names: ["mac", "mac地址"] },
    { key: "switchPort", label: "交换机端口", names: ["sfp端口", "交换机端口", "端口"] },
    { key: "powerPort", label: "PDU 端口", names: ["pdu端口", "电源端口", "pdu"] },
    { key: "vlan", label: "VLAN", names: ["vlan", "vlanid"] },
    { key: "spec", label: "配置", names: ["配置", "型号", "cpu", "内存", "硬盘"], many: true },
    { key: "address", label: "管理 IP 或方式", names: ["ipmi", "管理ip", "管理地址"] },
    { key: "bandwidth", label: "带宽", names: ["带宽"] }, { key: "traffic", label: "流量", names: ["流量"] },
    { key: "location", label: "机房或地区", names: ["机房", "机房或地区", "地区", "位置"] }, { key: "supplier", label: "供应商", names: ["供应商"] },
    { key: "ips", label: "使用的 IP", names: ["ipv4", "ipv6", "ip", "ip地址"], many: true }, entity, ...lease],
  network: [
    { key: "address", label: "IP 地址段", names: ["ip地址", "ipv4网段", "ip段", "地址段", "网段", "ip"] }, { key: "gateway", label: "网关", names: ["ipv4网关", "网关"] },
    { key: "address6", label: "IPv6 地址段", names: ["ipv6网段", "ipv6"] }, { key: "gateway6", label: "IPv6 网关", names: ["ipv6网关"] },
    { key: "vlan", label: "VLAN", names: ["vlan", "vlanid"] }, { key: "asn", label: "ASN", names: ["asn"] },
    { key: "location", label: "机房或地区", names: ["机房", "机房或地区", "地区", "位置"] }, { key: "supplier", label: "供应商", names: ["供应商"] }, entity, ...lease],
  domain: [
    { key: "name", label: "域名", names: ["域名", "domain"] }, { key: "registrar", label: "注册商", names: ["注册商", "主机商", "registrar"] },
    { key: "expiresOn", label: "到期日期", names: ["到期时间", "到期日", "到期日期", "到期", "expires"] }, { key: "renewal", label: "续费价格", names: ["续费价格", "续费", "价格"] },
    { key: "loginAccount", label: "登录账号", names: ["登录信息", "登录账号", "账号", "登录邮箱"] }, { key: "cloudflareAccount", label: "Cloudflare 账号", names: ["cf账号", "cloudflare账号", "cloudflare"] }, entity],
  company: [
    { key: "name", label: "公司名称", names: ["公司名", "公司名称", "公司全称", "公司"] }, { key: "registrationNumber", label: "注册编号", names: ["注册编号", "注册号", "公司编号"] },
    { key: "incorporationDate", label: "成立日期", names: ["注册时间", "成立日期", "成立时间", "注册日期"] }, { key: "agentExpiresOn", label: "注册代理到期日", names: ["注册代理账单", "注册代理到期", "注册代理到期日", "代理到期"] },
    { key: "registeredAddress", label: "注册地址", names: ["注册地址"] }, { key: "ein", label: "EIN", names: ["ein"] }, { key: "asn", label: "ASN", names: ["asn"] },
    { key: "arinOrg", label: "ARIN 组织", names: ["arin组织", "arin资源", "arinorg"] }, { key: "arinInfo", label: "ARIN 信息", names: ["arin申请人", "arin地址", "arin电话", "首次获取时间", "排队时间"], many: true }],
  customer: [
    { key: "name", label: "用户名称", names: ["用户名称", "用户", "客户", "客户名称", "姓名", "名称"] }, { key: "company", label: "公司", names: ["公司", "公司名称"] },
    { key: "email", label: "邮箱", names: ["邮箱", "用户邮箱", "email"] }, { key: "telegram", label: "Telegram", names: ["telegram", "tg", "用户tg"] }, { key: "wechat", label: "微信号", names: ["微信", "微信号", "wechat"] },
    { key: "whatsapp", label: "WhatsApp", names: ["whatsapp"] }, { key: "phone", label: "电话", names: ["电话", "手机", "手机号", "联系电话"] }],
};
/** At least one of these has to be known, or there is nothing to match a row by. */
export const TABLE_KEYS: Record<TableKind, string[]> = { server: ["name", "mac", "switchPort"], network: ["address", "address6"], domain: ["name"], company: ["name"], customer: ["name"] };
