import Link from "next/link";
import { cookies } from "next/headers";
import { LedgerNav } from "@/components/ledger-nav";
import { SizesProvider } from "@/components/paging";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readSizes, SIZE_COOKIE } from "@/lib/page-size";
import { logout } from "@/app/auth-actions";
export const dynamic = "force-dynamic";
export default async function LedgerLayout({children}: {children: React.ReactNode}) {
  await requireUser();
  const funds = await db.entity.count({ where: { type: "公司", archived: false, profile: { jurisdiction: "中国大陆" } } }) > 0;
  const sizes = readSizes((await cookies()).get(SIZE_COOKIE)?.value);
  return <div className="shell"><aside className="sidebar"><Link className="brand" href="/"><b>壹</b> OneLedger</Link><LedgerNav funds={funds}/><form action={logout}><button className="signout">退出登录</button></form></aside><main className="workspace"><SizesProvider initial={sizes}>{children}</SizesProvider></main></div>;
}
