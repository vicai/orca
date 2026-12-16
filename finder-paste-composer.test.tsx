// @vitest-environment happy-dom
// Proof for the Finder paste fix (stablyai/orca#71019); not part of the PR.
// Copy into src/renderer/src/components/native-chat/paste/ and run:
//   pnpm test src/renderer/src/components/native-chat/paste/finder-paste-composer.test.tsx
// The composer's real paste hook gets the paste event Chromium builds for a macOS Finder ⌘C:
// Finder's label as text/plain plus the copied file. The main-process clipboard read is stubbed
// with what macOS reports for that copy: the same label and the copied file's path.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { NativeChatAttachmentOwner } from '../attachments/uploads/native-chat-attachment-owner'
import { useNativeChatComposerAttachments } from '../attachments/chips/use-native-chat-composer-attachments'
import { clearNativeChatComposerDraftsForTests } from '../drafts/native-chat-draft-reset'
import { useNativeChatComposerPaste } from './use-native-chat-composer-paste'

vi.mock('@/store', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create(() => ({})) }
})

afterEach(() => {
  cleanup()
  clearNativeChatComposerDraftsForTests()
  useAppStore.setState({ unifiedTabsByWorktree: {}, runtimeStatusByEnvironmentId: new Map() })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const noop = () => {}

function mountComposer(scope: string, owner: NativeChatAttachmentOwner) {
  const setNotice = vi.fn()
  const insertTypedText = vi.fn((_text: string) => true)
  const continueFiles = vi.fn(async (_reserved: { path: string; chipId: string }[]) => {})
  const textareaRef = { current: null }
  const hook = renderHook(() => {
    const attachments = useNativeChatComposerAttachments({
      attachmentScopeKey: scope,
      allowWithoutTarget: true,
      acceptsImages: true,
      imageReferences: true,
      caret: 0,
      disabled: false,
      isComposing: () => false,
      resolveTarget: () => null,
      textareaRef,
      setCaret: noop,
      setDraft: noop,
      setNotice
    })
    const paste = useNativeChatComposerPaste({
      ...attachments,
      attachmentScopeKey: scope,
      acceptsImages: true,
      targetKey: 'target',
      disabled: false,
      caret: 0,
      resolveAttachmentOwner: () => owner,
      attachCopiedFiles: noop,
      captureCopiedFiles: () => continueFiles,
      insertTypedText,
      setCaret: noop,
      setNotice
    })
    return { ...attachments, ...paste }
  })
  return { ...hook, insertTypedText, continueFiles }
}

it.each([
  ['shown', 'Shot.png', 'Shot.png'],
  [
    'hidden, as for screenshots',
    'Screenshot 2026-12-15 at 10.00.00 AM',
    'Screenshot 2026-12-15 at 10.00.00 AM.png'
  ]
])(
  'a Finder copy with its extension %s attaches the copied file instead of typing its name',
  async (_case, finderLabel, fileName) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Orca'
    )
    const path = `/Users/me/Desktop/${fileName}`
    const saveClipboardImageAsTempFile = vi.fn(async () => '/tmp/orca-paste.png')
    vi.stubGlobal('api', {
      ui: {
        saveClipboardImageAsTempFile,
        readClipboardPasteContent: async () => ({
          text: finderLabel,
          filePaths: [path],
          linkHtml: '',
          hasImage: false
        }),
        readClipboardImageThumbnail: async () => null
      },
      fs: { getPathForFile: (file: File) => `/Users/me/Desktop/${file.name}` }
    })
    const composer = mountComposer(`agent-session:finder-${fileName}`, { kind: 'local' })
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', finderLabel)
    clipboardData.items.add(new File([new Uint8Array([137, 80, 78, 71])], fileName, { type: 'image/png' }))
    await act(async () => {
      composer.result.current.handlePaste(
        new ClipboardEvent('paste', { clipboardData, cancelable: true })
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(composer.insertTypedText.mock.calls).toEqual([])
    expect(
      composer.continueFiles.mock.calls.map(([reserved]) => reserved.map((entry) => entry.path))
    ).toEqual([[path]])
    expect(saveClipboardImageAsTempFile).not.toHaveBeenCalled()
  }
)
