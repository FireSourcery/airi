// The two functions that run in AIRI's own pages. Each one is sent as text, so it uses nothing from outside itself.

/** Selects a chat in the main window's page, once AIRI has loaded its chats: loading picks one of its own. */
export async function selectChat(id, within = 60_000, every = 250) {
  const until = Date.now() + within
  window.__airiVoiceRouting = id
  while (window.__airiVoiceRouting === id) {
    const chats = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('chat-session')
    if (chats?.isReady) {
      if (chats.activeSessionId !== id)
        await chats.setActiveSession(id)
      return 'selected'
    }
    if (Date.now() > until)
      return 'no chats'
    await new Promise(resolve => setTimeout(resolve, every))
  }
  return 'replaced'
}

/** The chat that a chat window's page shows, or nothing while it is hidden. */
export function openChat() {
  const chats = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?._s.get('chat-session')
  return document.visibilityState === 'visible' && chats ? chats.activeSessionId : ''
}
