# Read Google's pages for connected agents

Shifted has an MCP server, so that connected agents can use the accounts. It gets mail and events from Google's own web pages, with the session of the account. It does not use the Gmail API or the Calendar API.

A prototype tested this on 2026-12-28 with one real account. The results:

| Question | Result |
| --- | --- |
| Can Shifted read a whole message and leave it unread? | Yes. A request for the raw message left it in the unread feed. The print view of a conversation did too. |
| Can Shifted search Gmail in a hidden page? | Yes. Each row has the ID of the conversation and the ID of the last message. |
| Can Shifted read Calendar in a hidden page? | Yes. The week view has an ID and a text for each event, and the page of an event has its fields. |
| Can Shifted fill in a reply without taking the focus? | Yes. A second try on the same conversation, which then had a draft, found no Reply button. |
| Can Shifted put a file on a draft? | The file name showed in the draft. The test did not check that the upload ended. |

## Decision

1. Shifted reads a whole message with the raw message URL of Gmail, and a conversation with its print view. Both need a key that the Gmail page has (`GM_ID_KEY`). Reading never opens the conversation in a page, so Gmail does not mark it as read.
2. Search and Calendar use hidden pages. A connected agent never uses the pages that the person sees. Each account has at most one hidden Gmail page and one hidden Calendar page. They load when an agent needs them, and close after 5 idle minutes.
3. Each search loads Gmail again. In an open Gmail, the rows of the search before stay for a moment and look like the new ones. This costs about 4 to 6 seconds for each search.
4. A draft opens in a child window that does not take the focus. The person clicks Send or Save. Shifted has no code that clicks either button.
5. Shifted puts files on a draft with the debugger that Electron has inside the app. It opens no debugging port.
6. Every assumption about the markup of these pages is in one module. No script depends on a text of the page, because the page is in the language of the account.
7. Agents connect over HTTP on `127.0.0.1` with a token, or with a small helper program over stdio. The helper only passes messages on. It is a Go program, because the `RunAsNode` fuse is off and the person may have no Node.js.

## Consequences

- Google can change these pages at any time. Then a tool stops with an error until an update of Shifted fixes it. The tool never guesses.
- A draft reply opens the conversation, so Gmail marks it as read. The tool tells the agent this.
- A program that runs as the person can read the token file. It can also read the sessions of Shifted, so the token does not make this worse. The token stops web pages and other people on the same computer.
- Mail is untrusted text, and it can try to trick an agent. So an agent cannot send, save, or delete anything, and Shifted asks before it attaches a file.

## Considered Options

- The Gmail API and the Calendar API. Rejected for the same reasons as in `docs/adr/0001-wrap-gmail-web-interface.md`: they need a Google Cloud project and a review by Google.
- Open the message in a hidden Gmail page and mark it as unread again. Rejected because it changes the mailbox, and a failure leaves the message read.
- Let an agent send mail after a question. Rejected because a draft in Gmail shows the person everything that the message has.
- Start Shifted from the helper. Rejected because Shifted with its accounts must not open because of an agent.
