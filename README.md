# xcmo

**You built it. Nobody came.**

[xcmo](https://xcmo.ai) is an AI CMO: an AI marketing employee for founders and small teams. It runs on your own computer, Mac or Windows 11, inside Claude Code or Codex. It works out where your paying customers could come from, then does the work: [AI search](https://xcmo.ai/geo), [SEO](https://xcmo.ai/seo), [cold email](https://xcmo.ai/cold-email), [social media and short video](https://xcmo.ai/social).

This repository is the plugin that sets it up from inside your AI tool.

[中文说明](README.zh.md)

## Install

Claude Code:

```
/plugin marketplace add xcmo-ai/xcmo
/plugin install xcmo@xcmo
```

Codex:

```
codex plugin marketplace add xcmo-ai/xcmo
codex plugin add xcmo@xcmo
```

Open a new chat in your product's folder and say:

> Get me customers with xcmo

You can also skip the plugin and paste this into your AI tool, on a Mac:

> Install xcmo: run `curl -fsSL https://xcmo.ai/install.sh | sh` on this computer, do what it prints, then run xcmo init in this project’s folder, a new one if there is none. If you can’t run commands here, tell me to switch to Code in Claude or Codex in ChatGPT.

Or on Windows 11:

> Install xcmo: run `powershell -NoProfile -ExecutionPolicy Bypass -c "irm https://xcmo.ai/install.ps1 | iex"` on this computer, do what it prints, then run xcmo init in this project’s folder, a new one if there is none. If you can’t run commands here, tell me to switch to Code in Claude or Codex in ChatGPT.

## What happens next

1. It reads your website and tells you something true it found there. With your OK it also looks at your numbers. Then it asks you three questions at most.
2. It writes a marketing plan, with a sample for each channel. You approve it once, on the web or in your own words in chat.
3. It works from that plan on its own and adjusts to the results. It asks you before it replies to people who write to you, and before it spends money.
4. You get a short report every day and every week.

More on [how xcmo works](https://xcmo.ai/how-it-works), and on [whether it is safe to let an AI send for you](https://xcmo.ai/ai-marketing-safety).

## What you need

- A product people can buy online or book a call for. Not on sale yet? It starts by finding out who wants it.
- A Mac with Apple silicon and macOS 14.4 or later, or a PC with Windows 11.
- Claude Code or Codex, on your own subscription.

Signing up, the plan and approving it are free. A subscription starts when it is time to send: see [pricing](https://xcmo.ai/pricing).

## Read more

- [Can Claude Code do my marketing?](https://xcmo.ai/claude-code-marketing)
- [What is an AI CMO?](https://xcmo.ai/blog/what-is-an-ai-cmo)
- [How to choose an AI CMO](https://xcmo.ai/blog/how-to-choose-an-ai-cmo)
- [Which marketing channel should a solo developer try first?](https://xcmo.ai/blog/which-marketing-channel-first)

Making a tool of your own? Let people [sign in to it with xcmo](signin/README.md).

What changed in each version is in the [changelog](CHANGELOG.md). Questions: team@xcmo.ai.

## License

The files in this repository are under the [MIT license](LICENSE). The xcmo program they install is a commercial product with its own [terms](https://xcmo.ai/terms).
