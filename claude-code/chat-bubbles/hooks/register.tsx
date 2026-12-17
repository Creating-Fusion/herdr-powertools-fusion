import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderSurface } from 'claude-code'

// Chat-bubble mode for the terminal (herdr panes included): your prompts as
// right-aligned bubbles, Claude's replies as left bubbles with rendered
// markdown, and a Copy button on every bubble and code block.
// Toggle with /chat-bubbles [on|off]; the choice is kept across sessions.

const isOn = atom({ plugin: 'chat-bubbles', key: 'isOn' } as const, true)
const STORE_KEY = 'isOn'

const USER_BG = '#2b2a27'
const USER_BORDER = '#d97757'
const CLAUDE_BORDER = '#5a5853'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'chat-bubbles',
      description: 'Chat-bubble mode: on, off, or toggle (no argument)',
    })
    const saved = await $.store.get(STORE_KEY)
    if (typeof saved === 'boolean') {
      await update($, isOn, () => saved)
    }

    return next(e)
  })

  on('command.run', { command: 'chat-bubbles' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const current = await read($, isOn)
    const want = arg === 'on' ? true : arg === 'off' ? false : !current
    await update($, isOn, () => want)
    await $.store.set(STORE_KEY, want)

    return { text: `Chat-bubble mode ${want ? 'on' : 'off'}.` }
  })

  // Your messages: right-aligned, filled bubble.
  on('ui.render', { component: 'UserMessage', surface: 'terminal' }, async ($, e, next) => {
    // Notifications and agent-to-agent messages keep the engine's compact row.
    if (!(await read($, isOn)) || e.props.task || e.props.from) {
      return next(e)
    }
    const { Box, Text, Button } = $.ui.resolve(e)
    const cols = e.viewport?.columns ?? 100
    const text = e.props.text

    return (
      <Box flexDirection="column" alignItems="flex-end" marginTop={1}>
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={USER_BORDER}
          backgroundColor={USER_BG}
          paddingX={1}
          width={bubbleWidth(text, cols, 0.75)}
        >
          <Text>{text}</Text>
        </Box>
        <Box marginRight={1}>
          <Button
            key={`copy-${e.requestId}`}
            label="⧉ Copy"
            plain
            dimColor
            onPress={press => copy($, text, press.surface)}
          />
        </Box>
      </Box>
    )
  })

  // Claude's replies: left bubble, markdown rendered.
  on('ui.render', { component: 'AssistantMessage', surface: 'terminal' }, async ($, e, next) => {
    if (!(await read($, isOn)) || e.props.isSummary) {
      return next(e)
    }
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const cols = e.viewport?.columns ?? 100
    const text = e.props.text

    return (
      <Box flexDirection="column" alignItems="flex-start" marginTop={e.props.isFirstOfReply ? 1 : 0}>
        {e.props.isFirstOfReply && (
          <Text color={USER_BORDER} bold>
            ✻ Claude
          </Text>
        )}
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={CLAUDE_BORDER}
          paddingX={1}
          width={Math.max(20, Math.floor(cols * 0.9))}
        >
          <Markdown text={text} />
        </Box>
        <Box marginLeft={1}>
          <Button
            key={`copy-${e.requestId}`}
            label="⧉ Copy"
            plain
            dimColor
            onPress={press => copy($, text, press.surface)}
          />
        </Box>
      </Box>
    )
  })

  // Code blocks: a header with the language and a Copy button for just the code.
  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    if (!e.props.isClosed || !(await read($, isOn))) {
      return next(e)
    }
    const { Box, Text, Button } = $.ui.resolve(e)
    const source = e.props.source
    const block = await next(e)

    return (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Box justifyContent="space-between">
          <Text dimColor>{e.props.language || 'code'}</Text>
          <Button
            key={`copy-code-${e.requestId}`}
            label="⧉ Copy code"
            plain
            dimColor
            onPress={press => copy($, source, press.surface)}
          />
        </Box>
        {block}
      </Box>
    )
  })
}

function bubbleWidth(text: string, cols: number, maxShare: number): number {
  const longest = Math.max(...text.split('\n').map(line => line.length), 4)
  const max = Math.max(20, Math.floor(cols * maxShare))

  return Math.min(max, longest + 4)
}

async function copy(
  $: EngineInterface,
  text: string,
  surface: RenderSurface,
): Promise<void> {
  const { isCopied } = await $.ui.copy({ text, surface })
  $.ui.toast(isCopied ? 'Copied to clipboard' : 'Copy failed')
}
