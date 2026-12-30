"use client";
import { useState } from "react";

/** Whom a record of abuse is about. Left alone, it is whoever rented the address that day. */
export function AbuseUser({ customers, customerId, userName, other }: { customers: { id: string; name: string; archived: boolean }[]; customerId: string; userName: string; other: string }) {
  const [user, setUser] = useState(customerId || (userName ? other : ""));
  return <><label>滥用用户<select name="user" value={user} onChange={event => setUser(event.target.value)}><option value="">按当天的租用记录判断</option><option value={other}>其他用户，自己填写</option>
      {customers.map(c => <option key={c.id} value={c.id}>{c.name}{c.archived && "（已归档）"}</option>)}</select></label>
    {user === other && <label><span className="required">用户名称或邮箱</span><input name="userName" required maxLength={200} defaultValue={userName}/></label>}</>;
}
