# AI components

The kit's `ai-*` components draw a chat with a model: a conversation, messages, streamed
markdown, a prompt input with attachments, a model selector, reasoning, tool calls and
sources. They are kit components like any other (a `create<Name>` function, CSS in the
`vela.ui` layer over the design tokens, Zag state machines for behavior), so a kit theme
styles them too.

Nothing else in the kit imports them, and neither does Vela. A page carries them only when
it imports one, as with the kit's charts.

## A chat in a few lines

```ts
import { createTheme, ensureUIHost } from '@luxalgo/vela-ui/theme';
import { createAiConversation } from '@luxalgo/vela-ui/ai-conversation';
import { createAiMessage } from '@luxalgo/vela-ui/ai-message';
import { createAiPromptInput } from '@luxalgo/vela-ui/ai-prompt-input';
import { createAiResponse } from '@luxalgo/vela-ui/ai-response';

const app = document.getElementById('app')!;
ensureUIHost(app, createTheme());

const conversation = createAiConversation({ empty: { title: 'How can I help?' } });
const prompt = createAiPromptInput({
    onSubmit: async ({ text }) => {
        conversation.append(createAiMessage({ from: 'user', content: text }).el);
        const response = createAiResponse({ streaming: true });
        conversation.append(createAiMessage({ from: 'assistant', content: response.el }).el);
        prompt.setStatus('streaming');
        for await (const delta of askYourModel(text)) response.append(delta);
        response.setStreaming(false);
        prompt.setStatus('ready');
    },
});
app.append(conversation.el, prompt.el);
```

The components draw the chat; they do not talk to a model. Your code makes the request and
feeds the handles: `append` for text that arrives, `setStreaming` when it ends, `setStatus` on
the prompt input.

## The components

| Component | What it is |
| --- | --- |
| `ai-conversation` | The scrolling column. It follows its end while a response streams, lets go when the user scrolls back, and offers a button to return. Shows an empty state. |
| `ai-message` | One turn: a `user` bubble, a full-width `assistant` turn, or a `system` note. Holds attachments above its content and actions below. |
| `ai-response` | Markdown rendered as it streams. Only the block being written is rebuilt. |
| `ai-code-block` | Code with its language and a copy button. Takes a `highlight` function; the kit ships no highlighter. |
| `ai-prompt-input` | The text area and its footer: attach button, your tools, and a send button that follows the request's status. |
| `ai-attachments` | Files and cited documents as a `grid` of thumbnails, `inline` chips or a `list`. |
| `ai-model-selector` | A button that shows the current model and opens a search palette: models grouped by maker, with logos, keyboard navigation and an empty state. |
| `ai-reasoning` | A model's thinking, folded. Its header shimmers "Thinking…" while it streams, alone until the first word arrives, so it also covers the wait before a model thinks. Closed a moment after. |
| `ai-tool` | A tool call: name, status, parameters and result. A result can be an element of your own. |
| `ai-sources` | The pages a response drew on, folded under their count. |
| `ai-suggestions` | Prompts to send with one press. |
| `ai-actions` | The buttons under a message: copy, retry, a toggle. |
| `ai-shimmer` | Text with a highlight sweeping across it, for work in progress that has words. `duration` sets the seconds per sweep, `spread` the highlight's width per character, `as` the element. |
| `ai-loader` | Three pulsing dots, for a wait that has no words. |

What they stand on is published too, for a chat of your own: `@luxalgo/vela-ui/markdown`
(`parseMarkdown`), `@luxalgo/vela-ui/media` (the attachment shape, `mediaCategory`,
`fileToDataUrl`, `safeUrl`), `@luxalgo/vela-ui/stick` (`stickToBottom`),
`@luxalgo/vela-ui/disclosure`, `@luxalgo/vela-ui/copy` and `@luxalgo/vela-ui/search`.

## Behavior worth knowing

- **Zag machines.** Reasoning, tool calls and sources fold with the collapsible machine. The
  prompt input checks files with the file-upload machine. Copy buttons use the clipboard
  machine. The model selector's list runs the listbox machine, inside the kit's Dialog. A
  machine must be stopped: call `destroy()`, or `disposeWithin(root)` on a subtree you
  discard. `AiConversation.clear()` and `AiMessage.destroy()` do it for what they hold.
- **Following never fights the reader.** The conversation lets go at the first move toward
  the start, by wheel, touch, key or scrollbar, even while a response grows faster than the
  reader scrolls. While a pointer is held on it (a text selection, a drag of the scrollbar),
  arriving content does not move the page. A scroll the layout causes, such as reasoning that
  folds, does not let go. Following resumes when the reader scrolls back to within
  `threshold` px of the end, or presses the button. `stickToBottom` gives the same to a
  scroller of your own.
- **Embedded buttons are kit Buttons.** The send, attach, copy, remove and suggestion buttons
  keep the `button` slot, so a theme that restyles buttons restyles them too. Reach one
  from its parent part, for example `[data-slot='ai-prompt-input-footer'] > [data-slot='button']`.
- **A response is text until proven safe.** Raw HTML stays text. Links take web, mail and
  phone addresses only and open in a new tab. Images show as links unless you pass
  `images: true`, because a browser fetches an image address as soon as it renders.
- **Streaming markdown.** While `streaming` is on, a construct the text opened and has not
  closed yet reads as closed: bold text is bold from its first word, and an open fence is a
  code block.
- **Model logos are yours to supply.** The model selector calls your `logo(key)` function
  for a maker or a service. Return an address to a one-color SVG and it draws in the text's
  color, on any theme; return an element to draw it as it is; return nothing and the key's
  initial stands in. The kit fetches no logo on its own.
- **Sent files keep their preview address.** The prompt input creates an object URL for each
  image. After a submit the address belongs to the message that shows it: call
  `URL.revokeObjectURL` when you discard that message.
- **Icons.** The few icons these components add (`ai-attach`, `ai-stop`, `ai-tool`…) join the
  registry when one of them is created, not when the kit's icons load. Call `ensureAiIcons()`
  (`@luxalgo/vela-ui/ai-icons`) to use one yourself before that.
- **Words.** Every label goes through the kit's translator (`i18n` option, or
  `withKitTranslator`), under ids that start with `ui.ai.`.
