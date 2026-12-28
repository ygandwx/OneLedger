import { PageHead } from "@/components/page"
import { requireUser } from "@/lib/auth"
import { nameBots, readTelegram } from "@/lib/telegram-bots"
import { lastSent, waiting } from "../channel-state"
import { TelegramPanel } from "../telegram-panel"

export default async function TelegramPage() {
  await requireUser()
  const telegram = await readTelegram(), [bots, pending] = await Promise.all([nameBots(telegram.bots), waiting("Telegram")])
  return <><PageHead title="Telegram" description="用自己的机器人接收到期提醒。"/>
    {/* The tokens stay on the server. */}
    <TelegramPanel enabled={telegram.enabled} fromEnv={telegram.fromEnv} defaultId={telegram.defaultId} waiting={pending}
      bots={bots.map(bot => ({ id: bot.id, name: bot.name, username: bot.username, chat: bot.chat, chatId: bot.chatId, ...lastSent(bot) }))}/></>
}
