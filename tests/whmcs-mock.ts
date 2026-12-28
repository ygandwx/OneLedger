import type { IncomingMessage, ServerResponse } from "node:http"

type Row = Record<string, string | number | null>
/** Stands in for a WHMCS with invented customers. Answers in the shapes the real one uses, quirks included. */
export function mockWhmcs() {
  const state = {
    seen: [] as string[], refuse: "" as string, denied: [] as string[], page: 250,
    clients: [{ id: 1, firstname: "Test", lastname: "One", companyname: "Example &amp; Sons Ltd", email: "One@example.com" }, { id: 2, firstname: "测试", lastname: "二", companyname: "", email: "two@example.com" }, { id: 3, firstname: "No", lastname: "Invoice", companyname: "", email: "three@example.com" }] as Row[],
    invoices: [] as Row[], payments: [] as Row[],
  }
  const invoice = (id: number, userid: number, status: string, total: string, extra: Row = {}) => { state.invoices.push({ id, userid, invoicenum: "", date: "2026-12-01", duedate: "2026-12-08", datepaid: "0000-00-00 00:00:00", subtotal: total, credit: "0.00", tax: "0.00", tax2: "0.00", total, status, paymentmethod: "stripe", currencycode: "USD", updated_at: "2026-12-01 00:00:00", ...extra }) }
  const payment = (id: number, invoiceid: number, amountin: string, extra: Row = {}) => { state.payments.push({ id: String(id), userid: "1", currency: "0", gateway: "stripe", date: "2026-12-05 10:00:00", description: "Invoice Payment", amountin, fees: "0.00", amountout: "0.00", rate: "1.00000", transid: "tx_" + id, invoiceid: String(invoiceid), refundid: "0", ...extra }) }
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const parts: Buffer[] = []
    request.on("data", part => parts.push(part)).on("end", () => {
      const form = new URLSearchParams(Buffer.concat(parts).toString()), action = form.get("action") ?? "", send = (data: object, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data)), fail = (message: string) => send({ result: "error", message }, 403)
      state.seen.push(action)
      if (request.url !== "/billing/includes/api.php" || request.method !== "POST") return response.writeHead(404).end("<html>not here</html>")
      if (state.refuse === "html") return response.writeHead(403).end("<html>Just a moment...</html>")
      if (state.refuse === "move") return response.writeHead(301, { Location: "https://other.example.com/billing/includes/api.php" }).end()
      if (state.refuse) return fail(state.refuse)
      if (form.get("identifier") !== "id-1" || form.get("secret") !== "s-1") return fail("Authentication Failed")
      if (state.denied.includes(action)) return fail(`Invalid Permissions: API action "${action.toLowerCase()}" is not allowed`)
      const from = Number(form.get("limitstart") ?? 0), size = Math.min(state.page, Number(form.get("limitnum") ?? 25))
      const list = (outer: string, inner: string, rows: Row[], cut = true) => { const part = cut ? rows.slice(from, from + size) : rows; send({ result: "success", totalresults: rows.length, startnumber: from, numreturned: part.length, [outer]: part.length ? { [inner]: part } : "" }) }
      switch (action) {
        case "GetPaymentMethods": return send({ result: "success", totalresults: 2, paymentmethods: { paymentmethod: [{ module: "stripe", displayname: "信用卡（Stripe）" }, { module: "alipayme", displayname: "支付宝对私" }] } })
        case "GetCurrencies": return send({ result: "success", currencies: { currency: [{ id: 1, code: "USD" }, { id: 2, code: "HKD" }] } })
        case "GetClients": return list("clients", "client", state.clients)
        case "GetClientsDetails": return send({ result: "success", client: { id: Number(form.get("clientid")), currency_code: "HKD" } })
        case "GetInvoices": return list("invoices", "invoice", [...state.invoices].sort((a, b) => Number(b.id) - Number(a.id)))
        case "GetInvoice": { const found = state.invoices.find(i => i.id === Number(form.get("invoiceid"))); return found ? send({ result: "success", invoiceid: found.id, items: { item: [{ id: 1, type: "Hosting", description: `Server &#35;${found.id}\nMonthly`, amount: found.total }, ...(found.surcharge ? [{ id: 2, type: "Fee", description: "Payment Processing Fee (Credit Card)", amount: found.surcharge }] : [])] }, transactions: "" }) : fail("Invoice ID Not Found") }
        // The real one takes no page for transactions.
        case "GetTransactions": return list("transactions", "transaction", form.get("transid") ? state.payments.filter(p => p.transid === form.get("transid")) : state.payments, false)
        default: return fail("Action not found")
      }
    })
  }
  return { state, invoice, payment, handle }
}

type Settled = { id: string; amount: number; fee: number; currency: string }
/** Stands in for Stripe with invented charges. Amounts are in the smallest unit. */
export function mockStripe() {
  const state = { key: "rk_test_invented1", refuse: 0, page: 100, seen: [] as string[], charges: [] as Record<string, unknown>[], fees: [] as Record<string, unknown>[] }
  const settled = (id: string, amount: number, fee: number, currency: string): Settled => ({ id, amount, fee, currency })
  const charge = (id: string, date: string, amount: number, fee: number, extra: Record<string, unknown> = {}, currency = "hkd") => { const row: Record<string, unknown> & { refunds: { data: object[] } } = { id, object: "charge", amount, currency, created: Date.parse(date + "T04:00:00Z") / 1000, paid: true, captured: true, description: null, metadata: {}, payment_intent: null, payment_method: null, balance_transaction: settled("txn_" + id, amount, fee, currency), refunds: { data: [] }, ...extra }; state.charges.unshift(row); return row }
  const refund = (of: ReturnType<typeof charge>, id: string, amount: number, fee = 0) => { of.refunds.data.push({ id, amount, status: "succeeded", balance_transaction: settled("txn_" + id, -amount, fee, "hkd") }) }
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, "https://api.stripe.com"), send = (data: object, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data))
    state.seen.push(`${request.method} ${url.pathname}`)
    if (request.headers.authorization !== "Bearer " + state.key) return send({ error: { message: "Invalid API Key provided" } }, 401)
    if (state.refuse) return send({ error: { message: "no" } }, state.refuse)
    const list = url.pathname.endsWith("/balance_transactions") && url.searchParams.get("type") === "stripe_fee" ? state.fees : state.charges, since = Number(url.searchParams.get("created[gte]")), rows = list.filter(c => Number(c.created) >= since), from = rows.findIndex(c => c.id === url.searchParams.get("starting_after")) + 1, size = Math.min(state.page, Number(url.searchParams.get("limit")))
    send({ object: "list", data: rows.slice(from, from + size), has_more: rows.length > from + size })
  }
  const fee = (id: string, date: string, amount: number, description = "Radar (2026-01-01)") => { state.fees.unshift({ id, amount: -amount, fee: 0, net: -amount, currency: "hkd", type: "stripe_fee", description, created: Date.parse(date + "T04:00:00Z") / 1000 }) }
  return { state, charge, refund, fee, handle }
}
