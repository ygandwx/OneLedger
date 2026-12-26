import type { Metadata } from "next";
import "@fontsource-variable/libre-franklin/wght.css";
import "@fontsource-variable/noto-serif-sc/wght.css";
import "./globals.css";
export const metadata: Metadata = { title: "OneLedger · 个人财务记录", description: "个人与公司收支管理" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
