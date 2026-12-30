# Privacy Policy for Nova

**Last Updated: December 2026**

## Overview
Nova ("we", "our", or "the app") is committed to protecting your privacy. This policy explains how we handle information when you use our Safari extension and native apps.

## What Leaves Your Device
Nova has no servers and no analytics. It sends data only when you search, ask a question or summarize a page, and only to the services below.

### AI Providers (AI answers and summaries)
- **Searches**: when AI answers your search, Nova sends the text you typed to your configured AI provider (Perplexity, OpenAI, Anthropic, Google Gemini, OpenRouter, or a custom OpenAI-compatible endpoint). This happens in AI mode. In Smart mode, the Safari extension uses AI for questions and for most searches of more than one word. The Nova app uses it only when the search contains `?` or starts with the word what, how or why.
- **Page summaries**: when you choose Summarize Page in the toolbar popup, Nova sends the page's title, its address, and up to 3,000 characters of its text.
- **Questions in the popup**: Nova sends your question. If "Include this page" is on, it also sends the page's title, its address, and up to 2,000 characters of its text. Nova turns this on for questions that sound like they are about the page. The popup shows what will be sent, and you can change it before asking.
- **Page addresses** are sent without sign-in details, or anything after a `?` or `#`.
- **Your API key** is sent to your configured AI provider with each request, to identify your account. That provider's privacy policy covers how it uses what it receives. Nova never sends your key to any Nova-operated server.

### Web search
- **Safari extension**: a web search opens Google's results page for the text you typed.
- **Nova app**: a web search sends the text you typed to DuckDuckGo's instant answer service. The app may also show links that open the search on Google or DuckDuckGo.

### Site icons
Nova shows an emoji or the first letter of a site's name. It does not ask any service for site icons.

## What Stays on Your Device
- Settings, favorites, collections and search history
- Sites you often open from Nova's new tab page
- Summaries you choose to save, with the page's title and full address
- Recent AI answers from the Safari popup, kept in memory so repeating a request is instant. Safari forgets them when you quit

Nova reads a page's text only when you summarize it or include it in a question.

### Your API key
- **Safari extension**: kept in memory for the current Safari session. Safari forgets it when you quit, and Nova asks for it again.
- **Nova app**: kept in your device's Keychain.

## What We Don't Collect
We receive none of your data: no searches, browsing history, personal details, location, device identifiers or usage analytics.

## Data Security
Requests to your configured AI provider, Google and DuckDuckGo use HTTPS (unless you explicitly configure a local custom endpoint).

## Children's Privacy
Nova is not directed to children under 13. We don't knowingly collect information from children under 13.

## Changes to This Policy
We may update this privacy policy from time to time. Changes will be noted with an updated "Last Updated" date.

## Contact
For questions about this privacy policy or support inquiries, please open an issue at [github.com/andrew-bierman/nova/issues](https://github.com/andrew-bierman/nova/issues). The canonical hosted privacy policy is available at [biermancollective.com/privacy-policy](https://biermancollective.com/privacy-policy).

## Your Rights
You have the right to:
- Delete your local data: clear search history in Nova's settings, delete saved items, or remove the extension and app. To remove a key from the Keychain, clear the API key field in the app's settings first
- Disable the extension at any time
- Use the app without providing an API key (limited functionality)

## Compliance
This app complies with:
- Apple's App Store Review Guidelines
- Safari Web Extension policies
- General Data Protection Regulation (GDPR) principles

---

© 2025 Nova. All rights reserved.
