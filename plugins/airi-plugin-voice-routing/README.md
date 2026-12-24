# airi-plugin-voice-routing

An extension for the AIRI desktop app that sends speech to the chat that is open. In AIRI 0.17, automatic voice detection sends it to the main window's own chat instead, which can be an older one.

| Chat windows | Speech goes to |
|---|---|
| One is open | The chat it shows, also after you switch chats in it |
| Several are open | The one that came to the front last |
| None is open | The chat that was open last |

It has no settings. Push to Talk and the microphone button in a chat already use the open chat.

## Install

1. In AIRI, open Settings → System → Developer → **Plugin Host Debug**, choose **Import Folder**, and pick `extension/`.
2. Choose **Enable and Load**.

AIRI copies the folder on import, to `extensions/v1/airi-plugin-voice-routing/` in its data folder. To update it, quit AIRI, copy `extension/` over that folder, and start AIRI.

## How It Works

Voice detection runs in the main window and reads the chat selected there, but each AIRI window has its own selection. Each chat window tells AIRI's main process which chat it shows, for Push to Talk. The extension listens to that message and selects the same chat in the main window.

## Limits

- **It selects the chat in the main window,** so a voice call and anything else that uses the main window's chat follow the open chat too.
- **It uses an unofficial way in.** It relies on the message `eventa:event:electron:chat:session-shown` and the store `chat-session` with `isReady`, `activeSessionId` and `setActiveSession`. Built for 0.17.0: an update that renames one turns the extension off. AIRI itself keeps working.
- **It reads which chat is open, not the chat,** and sends nothing out.

Problems are in `logs/airi-voice-routing.log` in AIRI's data folder (`%APPDATA%\ai.moeru.airi` on Windows).

## Test

```
pnpm -F @proj-airi/airi-plugin-voice-routing test:run
```
