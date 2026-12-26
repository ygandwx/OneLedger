import type { CompanyProfile } from "@prisma/client";

export const jurisdictionGroups = [
  { name: "常用", places: ["中国大陆", "中国香港", "新加坡", "美国", "英国", "英属维尔京群岛", "开曼群岛"] },
  { name: "亚洲与大洋洲", places: ["中国澳门", "中国台湾", "日本", "韩国", "马来西亚", "泰国", "越南", "印度尼西亚", "菲律宾", "印度", "阿联酋", "澳大利亚", "新西兰"] },
  { name: "欧洲", places: ["爱尔兰", "爱沙尼亚", "德国", "法国", "荷兰", "卢森堡", "瑞士", "西班牙", "意大利", "塞浦路斯", "马耳他"] },
  { name: "美洲与离岸地区", places: ["加拿大", "墨西哥", "巴西", "百慕大", "塞舌尔", "马绍尔群岛", "萨摩亚", "毛里求斯", "巴拿马", "伯利兹"] },
];
export const jurisdictions = jurisdictionGroups.flatMap(group => group.places);

/** Adding a company with its place of registration starts a profile. Until more is filled in, it holds no history of its own. */
export function isBareProfile(profile: CompanyProfile, entityName: string) {
  const { entityId: _id, fullName, jurisdiction: _place, ...details } = profile;
  return fullName === entityName && Object.values(details).every(value => !value);
}
