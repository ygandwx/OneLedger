import type { CompanyProfile } from "@prisma/client";
import { InvalidRecord } from "./invalid-record";

export const jurisdictionGroups = [
  { name: "常用", places: ["中国大陆", "中国香港", "新加坡", "美国", "英国", "英属维尔京群岛", "开曼群岛"] },
  { name: "亚洲与大洋洲", places: ["中国澳门", "中国台湾", "日本", "韩国", "马来西亚", "泰国", "越南", "印度尼西亚", "菲律宾", "印度", "阿联酋", "澳大利亚", "新西兰"] },
  { name: "欧洲", places: ["爱尔兰", "爱沙尼亚", "德国", "法国", "荷兰", "卢森堡", "瑞士", "西班牙", "意大利", "塞浦路斯", "马耳他"] },
  { name: "美洲与离岸地区", places: ["加拿大", "墨西哥", "巴西", "百慕大", "塞舌尔", "马绍尔群岛", "萨摩亚", "毛里求斯", "巴拿马", "伯利兹"] },
];
export const jurisdictions = jurisdictionGroups.flatMap(group => group.places);

/** American companies are registered with a state. In the order of the English names, which the filings use. */
export const usStates: [string, string][] = [
  ["阿拉巴马州", "Alabama"], ["阿拉斯加州", "Alaska"], ["亚利桑那州", "Arizona"], ["阿肯色州", "Arkansas"],
  ["加利福尼亚州", "California"], ["科罗拉多州", "Colorado"], ["康涅狄格州", "Connecticut"], ["特拉华州", "Delaware"],
  ["哥伦比亚特区", "District of Columbia"], ["佛罗里达州", "Florida"], ["佐治亚州", "Georgia"], ["夏威夷州", "Hawaii"],
  ["爱达荷州", "Idaho"], ["伊利诺伊州", "Illinois"], ["印第安纳州", "Indiana"], ["艾奥瓦州", "Iowa"],
  ["堪萨斯州", "Kansas"], ["肯塔基州", "Kentucky"], ["路易斯安那州", "Louisiana"], ["缅因州", "Maine"],
  ["马里兰州", "Maryland"], ["马萨诸塞州", "Massachusetts"], ["密歇根州", "Michigan"], ["明尼苏达州", "Minnesota"],
  ["密西西比州", "Mississippi"], ["密苏里州", "Missouri"], ["蒙大拿州", "Montana"], ["内布拉斯加州", "Nebraska"],
  ["内华达州", "Nevada"], ["新罕布什尔州", "New Hampshire"], ["新泽西州", "New Jersey"], ["新墨西哥州", "New Mexico"],
  ["纽约州", "New York"], ["北卡罗来纳州", "North Carolina"], ["北达科他州", "North Dakota"], ["俄亥俄州", "Ohio"],
  ["俄克拉何马州", "Oklahoma"], ["俄勒冈州", "Oregon"], ["宾夕法尼亚州", "Pennsylvania"], ["罗得岛州", "Rhode Island"],
  ["南卡罗来纳州", "South Carolina"], ["南达科他州", "South Dakota"], ["田纳西州", "Tennessee"], ["得克萨斯州", "Texas"],
  ["犹他州", "Utah"], ["佛蒙特州", "Vermont"], ["弗吉尼亚州", "Virginia"], ["华盛顿州", "Washington"],
  ["西弗吉尼亚州", "West Virginia"], ["威斯康星州", "Wisconsin"], ["怀俄明州", "Wyoming"],
];

/** Petty cash and claims are kept the way companies in mainland China do. */
export const isMainland = (subject: { type: string; jurisdiction?: string | null } | null | undefined) => subject?.type === "公司" && subject.jurisdiction === "中国大陆";

/** The state only means something for the United States. */
export function readState(jurisdiction: string, state: string) {
  if (jurisdiction !== "美国" || !state) return "";
  if (!usStates.some(([name]) => name === state)) throw new InvalidRecord("请从列表中选择注册州");
  return state;
}
export const registeredIn = (profile?: { jurisdiction: string; state: string } | null) => [profile?.jurisdiction, profile?.state].filter(Boolean).join(" · ");

/** Adding a company with its place of registration starts a profile. Until more is filled in, it holds no history of its own. */
export function isBareProfile(profile: CompanyProfile, entityName: string) {
  const { entityId: _id, fullName, jurisdiction: _place, state: _state, agentCurrency: _currency, ...details } = profile;
  return fullName === entityName && Object.values(details).every(value => !value);
}
