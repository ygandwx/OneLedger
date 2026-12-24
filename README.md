# OneLedger

单人自用的个人与公司财务账本。界面使用简体中文，首次登录需设置密码和 TOTP 验证器。

## VPS 部署

准备带 Docker Compose 的 Linux VPS，把域名的 DNS 指向该主机，开放 80 和 443 端口。在新的空目录中运行：

```sh
git clone https://github.com/ygandwx/OneLedger.git
cd OneLedger
cp .env.example .env
openssl rand -hex 32
```

将生成的随机值填入 .env 的 SETUP_TOKEN，并设置 DOMAIN。运行 `docker compose up -d --build`，通过 HTTPS 打开域名，使用初始化口令创建账号并设置验证器。账号创建后初始化页自动关闭。Caddy 负责签发和续签证书。应用仅在 Compose 内部网络监听。数据库、上传文件和备份使用持久卷 ledger_data。

## 绑定验证器与登录

首次打开初始化页，先输入 SETUP_TOKEN，再为账本设置用户名、密码，向验证器添加页面显示的密钥。使用基于时间的 SHA-1、6 位数字、30 秒周期。在同一浏览器内，刷新或输错验证码后可继续使用这次绑定的密钥，有效期为 30 分钟。

建账成功后会自动进入账本。每组验证码只能成功使用一次；若立即退出，请等验证器换到下一组数字再登录。若多轮新码仍提示无效，请核对建账时的用户名和密码，选择当时成功绑定的 OneLedger 条目，并确认手机与 VPS 的系统时间已同步。若触发尝试次数限制，请等待 15 分钟再试。

登录后打开「设置与通知 → 修改密码」，填写当前密码、两次新密码和一组新的动态验证码。保存后当前浏览器保持登录，其他会话退出。

已有部署可在仓库目录中运行 `git pull --ff-only` 和 `docker compose up -d --build app` 更新。升级沿用已有账号、验证器密钥和账本数据。

## 本地开发

使用 Node.js 24。复制 .env.example 为 .env，将 DATABASE_URL 改为 file:/绝对路径/data/ledger.db，DATA_DIR 改为同一绝对目录，手动创建该目录。仅本机 HTTP 调试时设 COOKIE_SECURE=false。填入 SETUP_TOKEN，再运行：

```sh
npm ci
npm run db:deploy
npm run dev
```

打开 http://localhost:3000。生产验证使用 `npm run build` 与 `npm start`。完整需求见 [docs/SPEC.md](docs/SPEC.md)，实现约定见 [docs/DECISIONS.md](docs/DECISIONS.md)。

## 资料与多币种记账

左侧「资料」分为支付账户、网站与账号、个人与公司。点「添加」或列表里的「编辑」，会在右侧打开表单，归档和删除在编辑表单底部。添加账号时可以同时新建网站，并选择默认扣款账户。更换扣款账户从当天起生效，变更记录见「扣款绑定历史」。点击「删除」会先显示记录名称，确认后才会移除。有关联历史时，页面会列出原因，可归档资料或结束仍在使用的绑定。

银行账户可只填后四位，或填写完整账号，列表里始终只显示后四位。银行卡只记后四位。除微信和支付宝外，每个账户可勾选多个币种，交易币种在其中时按该币种入账。完整账号会随数据库进入备份，请妥善保管。

信用卡可维护额度、账单日、还款日和年费。主体的默认币种用于预填支出原币，支付账户的默认支付币种用于预填入账币种。实际交易可分别选择两种币种。例如，公司默认 CNY、卡默认 USD，仍可将一笔交易记为 EUR 原币、HKD 入账。修改默认值后，已记录的支出和退款继续使用各自记录的币种。

### 微信、支付宝的余额与绑定卡

先在「资料 → 支付账户」分别添加钱包和银行卡。记支出时，支付账户选微信、支付宝或 PayPal，再在「资金来源」选择余额或实际扣款的卡。支出列表可按支付渠道、实际扣款账户和钱包资金来源筛选，报表可按「实际扣款账户」或「支付渠道」分组。升级前的钱包支出显示为未区分，可编辑补选。

### 收入、转账与虚拟货币

- **收入**：在「收支明细」点「记收入」，选择收款账户和归属主体，可填付款方、平台手续费，并上传开出的发票。报表按扣除手续费后的到账金额计入。
- **转账**：充值、提现、还信用卡、买卖虚拟货币等自己账户之间的往来，记在「转账记录」。本金不计入收支，手续费计入支出。
- **虚拟货币**：支持 USDT、USDC、XMR。先在「资料 → 支付账户」添加交易所账户或链上钱包。折算报表前，在「汇率」手动录入报价，例如 1 USDT 兑 USD。之后没有新报价时沿用最近一条，XMR 等波动较大的币种请及时更新。

## 报表、汇率和备份

在「汇率」中获取行情或录入手动报价，再到「报表」选择交易期间、主体、币种及分组，导出当前筛选的 CSV。汇率来源为 [Frankfurter v2](https://frankfurter.dev/)。FX_CRON、BACKUP_CRON、REMINDER_CRON 均采用 TZ 时区，修改 .env 后运行 `docker compose up -d --force-recreate app`。

每天默认 03:30 执行 SQLite `VACUUM INTO`，归档数据库快照和 uploads 到 /data/backups，成功后保留最近 30 份。应定期将压缩包另存到 VPS 以外的位置。以下命令列出备份并复制一份到宿主机；把示例文件名替换为实际文件名。

```sh
docker compose exec app ls -lh /data/backups
docker compose cp app:/data/backups/oneledger-实际时间.tar.gz ./restore.tar.gz
```

### 从备份恢复

在含有效 .env 的仓库目录操作。以下命令适用于默认数据库路径 /data/ledger.db。先检查归档，再停掉 app。下面的命令先在临时目录解包并检查文件，再把现有数据库、WAL 和附件移到 before-restore 目录。保留该目录直至恢复验证完成。

```sh
tar -tzf restore.tar.gz
docker compose stop app
docker compose run --rm -T --no-deps app sh -ec '
  cd /data
  staged=$(mktemp -d /data/restore-staging-XXXXXX)
  tar -xzf - -C "$staged"
  test -s "$staged/ledger.db"
  test -d "$staged/uploads"
  previous=$(mktemp -d /data/before-restore-XXXXXX)
  for item in ledger.db ledger.db-wal ledger.db-shm uploads; do
    if [ -e "$item" ]; then mv "$item" "$previous/"; fi
  done
  mv "$staged/ledger.db" "$staged/uploads" /data/
  rmdir "$staged"
' < ./restore.tar.gz
docker compose up -d app
```

恢复后用备份时的账号及 TOTP 登录，核对一笔交易并下载其附件。若需回退，先停止 app，再将恢复出的数据库、WAL 和 uploads 移出数据目录，将 before-restore 目录中原有的文件移回原位。

## 周期事项与提醒

在「周期事项」新建订阅或年度事项，选择提醒天数（例如 7,1）。到期当天也会提醒；只提醒的事项逾期后一直留在首页并标红，每天提醒，直到点「完成本期」（首页和列表中都有）、修改到期日、暂停或取消；每日任务按原定日推算下期，小月取月末。启用自动生成后，待确认扣款会显示在首页。

「暂停或取消」里可以暂停、恢复、取消事项，并查看完成、付款和取消的历史。取消和完成的事项移到「已结束」。恢复时从所填日期开始，不补记暂停期间。

卡片和带到期日的文件过期后也会一直留在首页并每天提醒，点「处理」选择结果：

- **卡片**：同卡续期、已更换新卡（旧卡上的账号和周期付款一起转到新卡）、已销毁。旧卡的收支记录保持不变。
- **合同和证照**：续期会新增一期，续签文件选填，「续期与历史」里可查看以往各期；不再续约时标为已终止。文件默认提前 30、7、1 天提醒，可逐份修改。

站内通知可在「设置与通知」查看。若启用 Telegram，先在 Telegram 中向自己的机器人发起对话，设置 TELEGRAM_BOT_TOKEN 和 TELEGRAM_CHAT_ID，重新创建 app 服务后使用设置页的测试按钮。每日消息按业务日期合并，发送失败将在下次运行重试。

## 公司档案与附件

「公司档案」保存注册、地址、财年及董事股东资料。可从公司档案、周期事项或支出记录进入关联文件；录入收支时可选「保存并上传发票」。每个附件最多 25 MiB，保存在 /data/uploads，通过登录后的预览或下载链接访问。分类选「发票收据」时，可填写发票号码、开票日期、税额、销售方和购买方，并在文件列表中按号码或名称查找。收支列表的「附件」显示份数，点开后在原页面查看文件名、预览、下载和上传，不用离开列表。「文件与发票」按分类分页，可按公司或个人、年份或月份筛选，并按月份、主体、分类或收支分组。日期依次取开票日期、交易日期、上传日期。附件先归档，再到「查看归档」中永久删除；删除前生成的备份里仍会保留该文件，直到备份轮换。生产部署请妥善保管 .env、数据卷及备份，备份内包含账号的 TOTP 密钥和财务资料。

## 运行测试

`npm test` 覆盖金额最小单位、汇率回退及交叉换算、月末与闰年、还款跨月、报表净额和垫付口径，钱包余额与绑定卡的区分、筛选和旧数据迁移，以及收入净额、转账校验、虚拟货币精度与报价。
