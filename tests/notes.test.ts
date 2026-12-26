import test from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Notes } from "../components/notes"
import { noteBlocks, noteTitle } from "../lib/notes"

const html = (text: string) => renderToStaticMarkup(createElement(Notes, null, text))

test("连续的“名称: 内容”对齐成条目，保留内容里的冒号、网址和 Windows 换行", () => {
  assert.deepEqual(noteBlocks("Beneficiary (收款户名): DEMO LTD\r\nSWIFT / BIC (识别码):DEMOHKHH\r\n网址：https://a.example:8080/x"),
    [{ facts: [["Beneficiary (收款户名)", "DEMO LTD"], ["SWIFT / BIC (识别码)", "DEMOHKHH"], ["网址", "https://a.example:8080/x"]] }])
  assert.deepEqual(noteBlocks("说明一句\n\n甲: 1\n乙: 2\n\n- 丙: 3\n- 丁: 4"), [{ text: "说明一句" }, { facts: [["甲", "1"], ["乙", "2"]] }, { text: "- 丙: 3\n- 丁: 4" }])
  assert.deepEqual(noteBlocks("https://a.example\nhttps://b.example"), [{ text: "https://a.example\nhttps://b.example" }])
  assert.deepEqual(noteBlocks("```\n甲: 1\n\n乙: 2\n```"), [{ text: "```\n甲: 1\n\n乙: 2\n```" }])
  assert.deepEqual(noteBlocks("  \n"), [])
})

test("备注按 Markdown 显示，HTML、脚本链接和图片不生效", () => {
  assert.match(html("**重点**\n第二行\n\n- 一\n- 二"), /<strong>重点<\/strong><br\/>\s*第二行[\s\S]*<ul>\s*<li>一<\/li>/)
  const risky = html("<script>alert(1)</script>\n\n[x](javascript:alert(1)) ![p](https://a.example/p.png)")
  assert.doesNotMatch(risky, /<script|javascript:|<img/)
})

test("用备注作标题时只取第一行并去掉标记", () => {
  assert.equal(noteTitle("\n## **年费** [账单](https://a.example)\n第二行"), "年费 账单")
  assert.equal(noteTitle("snake_case 5*3"), "snake_case 5*3")
  assert.equal(noteTitle(""), "")
})
