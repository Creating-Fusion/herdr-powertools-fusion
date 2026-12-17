export type ChatBubblesMode = boolean

declare module 'claude-code' {
  interface PluginState {
    'chat-bubbles': { isOn: ChatBubblesMode }
  }
}
