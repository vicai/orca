// Proof for the Finder paste fix (stablyai/orca#71019); not part of the PR.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { dismissSetupScriptPrompts } from './workspaces/sidebar/sidebar-setup-prompt'
import {
  activateBotHomeChatTab,
  installClaudeStubForGolden
} from './golden-journeys/multi-window/multi-window-bot-golden-setup'
import { folderWorkspaceKey } from '../../src/shared/workspace/identity/workspace-scope'

const label = process.env.PROOF_LABEL ?? 'run'
const outDir = process.env.PROOF_OUT_DIR ?? path.join(os.tmpdir(), 'orca-finder-paste-proof')
const stubRoot = mkdtempSync(path.join(os.tmpdir(), 'orca-finder-paste-stub-'))
const stub = installClaudeStubForGolden(stubRoot)
const shownName = 'Screenshot 2026-12-15 at 10.00.00 AM'

/** A 960x600 PNG that reads as a screenshot thumbnail: a window on a gradient. */
function screenshotLikePng(): Buffer {
  const [width, height] = [960, 600]
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inWindow = x > 140 && x < 820 && y > 110 && y < 500
      const inTitle = inWindow && y < 150
      const t = (x + y) / (width + height)
      const rgb = inTitle
        ? [214, 219, 230]
        : inWindow
          ? [250, 250, 252]
          : [Math.round(40 + 90 * t), Math.round(90 + 40 * t), Math.round(200 + 40 * t)]
      raw.set(rgb, y * (width * 3 + 1) + 1 + x * 3)
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

test.use({
  orcaAppExtraEnv: { PATH: `${stub.binDir}${path.delimiter}${process.env.PATH ?? ''}` }
})

test('a Finder-shaped paste into the chat composer', async ({ orcaPage: page }) => {
  mkdirSync(outDir, { recursive: true })
  await waitForSessionReady(page)
  await dismissSetupScriptPrompts(page)
  await page.evaluate(async (wrapperPath) => {
    await window.__store!.getState().updateSettings({
      nativeChatProviders: { claude: true, codex: true },
      defaultTuiAgent: 'claude',
      claudeCodeThemeSyncOffer: 'settled',
      agentCmdOverrides: { claude: wrapperPath }
    })
  }, stub.wrapperPath)

  const bot = await page.evaluate(async () => {
    const response = (await window.api.runtime.call({
      method: 'bots.create',
      params: { name: 'Paste check', agent: 'claude' }
    })) as { result?: { bot?: { id?: string; folderWorkspaceId?: string } } }
    const created = response?.result?.bot
    if (!created?.id || !created.folderWorkspaceId) {
      throw new Error(`bots.create failed: ${JSON.stringify(response)}`)
    }
    return { id: created.id, folderWorkspaceId: created.folderWorkspaceId }
  })
  const homeKey = folderWorkspaceKey(bot.folderWorkspaceId)
  let sessionId = ''
  await expect
    .poll(
      async () => {
        sessionId = await page.evaluate(async (id) => {
          const response = (await window.api.runtime.call({ method: 'bots.list' })) as {
            result?: { bots?: { id: string; chatSessionId?: string | null }[] }
          }
          return response?.result?.bots?.find((entry) => entry.id === id)?.chatSessionId ?? ''
        }, bot.id)
        return sessionId
      },
      { timeout: 30_000, message: 'Home Chat session never appeared' }
    )
    .not.toBe('')
  let tabId = ''
  await expect
    .poll(
      async () => {
        tabId = await page.evaluate(
          ({ key, sid }) =>
            window.__store
              ?.getState()
              .unifiedTabsByWorktree[key]?.find(
                (entry) => entry.contentType === 'agent-session' && entry.entityId === sid
              )?.id ?? '',
          { key: homeKey, sid: sessionId }
        )
        return tabId
      },
      { timeout: 25_000, message: 'Home Chat tab never appeared' }
    )
    .not.toBe('')
  await activateBotHomeChatTab(page, homeKey, tabId)

  const editor = page.locator('[data-native-chat-prompt-editor]:visible').first()
  await expect(editor).toBeVisible({ timeout: 30_000 })
  await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 30_000 })
  await page.waitForTimeout(1_500)

  // The copied file, under the name macOS gives screenshots.
  const desktop = path.join(mkdtempSync(path.join(os.tmpdir(), 'orca-finder-paste-desktop-')), 'Desktop')
  mkdirSync(desktop)
  const filePath = path.join(desktop, `${shownName}.png`)
  writeFileSync(filePath, screenshotLikePng())
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'proof-finder-file'
    input.style.display = 'none'
    document.body.append(input)
  })
  await page.setInputFiles('#proof-finder-file', filePath)

  await editor.click()
  // The composer card alone: the row under it names this machine.
  const card = await editor.evaluate((node) => {
    for (let element = node.parentElement; element; element = element.parentElement) {
      const style = getComputedStyle(element)
      if (parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderTopLeftRadius) >= 8) {
        const rect = element.getBoundingClientRect()
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      }
    }
    throw new Error('composer card not found')
  })
  const cardShot = async (name: string): Promise<void> => {
    const box = await editor.evaluate((node, initial) => {
      for (let element = node.parentElement; element; element = element.parentElement) {
        const rect = element.getBoundingClientRect()
        if (Math.abs(rect.x - initial.x) < 1 && Math.abs(rect.width - initial.width) < 1) {
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        }
      }
      return initial
    }, card)
    await page.screenshot({
      path: path.join(outDir, name),
      clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 15 }
    })
  }
  await cardShot(`${label}-0-composer-before-paste.png`)
  // Finder's ⌘C as Chromium hands it to a paste: its shown name as text, then the file itself.
  const dispatched = await page.evaluate((name) => {
    const input = document.querySelector<HTMLInputElement>('#proof-finder-file')
    const file = input?.files?.[0]
    const target = document.activeElement
    if (!file || !target?.hasAttribute('data-native-chat-prompt-editor')) {
      throw new Error('composer editor is not focused')
    }
    const data = new DataTransfer()
    data.setData('text/plain', name)
    data.items.add(file)
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return {
      defaultPrevented: event.defaultPrevented,
      eventFiles: Array.from(data.files, (entry) => `${entry.name} (${entry.type})`),
      eventFilePath: window.api.fs.getPathForFile(file)
    }
  }, shownName)
  await page.waitForTimeout(4_000)

  const scope = page.locator('[data-native-chat-composer-scope]:visible').first()
  const facts = {
    build: label,
    dispatched,
    composerText: (await editor.innerText()).trim(),
    imageReferencePills: await scope.locator('[data-native-chat-image-reference]').count(),
    imageThumbnails: await scope.locator('[data-native-chat-copy-image-src]').count(),
    thumbnailSources: await scope
      .locator('[data-native-chat-copy-image-src]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-native-chat-copy-image-src')))
  }
  writeFileSync(path.join(outDir, `${label}-facts.json`), `${JSON.stringify(facts, null, 2)}\n`)
  await cardShot(`${label}-1-composer-after-paste.png`)
})
