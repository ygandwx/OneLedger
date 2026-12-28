import { SettingsNav } from "@/components/settings-nav";

/** The settings and the rates share a second column of links beside the main one. */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <div className="with-subnav"><SettingsNav/><div className="workspace">{children}</div></div>;
}
