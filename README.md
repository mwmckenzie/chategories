# Chategories

A category-based word game played against, and scored by, the AI of your choice.

**Play: https://mwmckenzie.github.io/chategories/**

Draw a letter, then name something in each category that starts with it before the timer runs out. The AI plays the same hand, and a judge rules on every answer without knowing whose it is.

## Connecting an AI

Open **Settings → AI**, pick a provider and paste your own API key. Opponent and judge can be different AIs.

| Works with | |
|---|---|
| Hosted | ChatGPT (OpenAI), Claude (Anthropic), Gemini (Google), Grok (xAI), Mistral, DeepSeek, Groq, OpenRouter |
| Custom or local | Any OpenAI-compatible server, such as Ollama or LM Studio. It must allow requests from the site's origin (for Ollama, set `OLLAMA_ORIGINS`). |

With no key you can still practice alone and score yourself.

### About your key

- The site has no server. Your key goes from your browser directly to the provider you chose, which bills you for use.
- Keys are forgotten when you close the tab, unless you turn on **Remember keys on this device**. Remembered keys are stored unencrypted in the browser, where any page on the same `github.io` address could read them.
- A key with a low spending limit is a sensible choice.

## Development

Plain HTML, CSS and JavaScript modules. There is no build step and there are no runtime dependencies.

To run it locally, serve the folder with any web server, for example `python -m http.server 8080`, then open http://localhost:8080.

| File | Purpose |
|---|---|
| `js/engine.js` | Rules and scoring |
| `js/providers.js` | Provider list and API calls. Add a provider or change a default model here |
| `js/referee.js` | Prompts for playing and judging |
| `js/categories.js` | Category packs |
| `js/config.js` | Default settings, presets, saved data |
| `js/main.js`, `js/settings-ui.js` | Interface |

To deploy, publish the folder root with GitHub Pages.

Never commit an API key to this repository: everything in it is public.

The [Inter](https://rsms.me/inter/) typeface is included under the SIL Open Font License.
